import toast from 'react-hot-toast';

const RAW = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const API_BASE = `${RAW}/api`;

const KEYS = { shop: 'dp_shop_token', admin: 'dp_admin_token' };
export const tokens = {
  get: (who) => localStorage.getItem(KEYS[who]),
  set: (who, t) => localStorage.setItem(KEYS[who], t),
  clear: (who) => localStorage.removeItem(KEYS[who]),
};

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const REQUEST_TIMEOUT_MS = 95000; // Render FREE cold start can take ~60s
const SLOW_MS = 6000;
const WAKE_TOAST = 'server-wake';
// Render free sleeps after ~15 min without traffic. While we got an answer recently the server is
// awake, so a slow request is just a big file / slow internet: never show the "connecting" notice then.
const AWAKE_FOR_MS = 12 * 60 * 1000;
let lastOkAt = 0;
let slowCount = 0;
export const serverAwake = () => Date.now() - lastOkAt < AWAKE_FOR_MS;
const markOk = () => { lastOkAt = Date.now(); };

/**
 * Small "Connecting…" notice, only when the server was idle (likely waking up) AND the request is slow.
 * Pass force=true to show it even if the server looks awake (not used by default).
 */
export function slowNotice(force = false) {
  if (!force && serverAwake()) return () => {};
  let shown = false;
  const t = setTimeout(() => {
    if (!force && serverAwake()) return; // another request already reached the server
    shown = true;
    slowCount += 1;
    toast.loading('Connecting… Please Wait A Moment', { id: WAKE_TOAST });
  }, SLOW_MS);
  return () => {
    clearTimeout(t);
    if (shown) {
      slowCount -= 1;
      if (slowCount <= 0) { slowCount = 0; toast.dismiss(WAKE_TOAST); }
    }
  };
}

// Keep the server awake while a shop / admin dashboard is open in a visible tab (no cold starts mid-work)
if (typeof window !== 'undefined') {
  setInterval(() => {
    if (document.hidden) return;
    if (!localStorage.getItem(KEYS.shop) && !localStorage.getItem(KEYS.admin)) return;
    if (Date.now() - lastOkAt < 8 * 60 * 1000) return;
    fetch(`${API_BASE}/health`, { cache: 'no-store' }).then((r) => { if (r.ok) markOk(); }).catch(() => {});
  }, 4 * 60 * 1000);
}

export const newIdempotencyKey = () => {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID().replace(/-/g, '');
  const b = new Uint8Array(16);
  window.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
};

const RETRYABLE = new Set([0, 502, 503, 504]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inflight = new Map(); // same POST/PATCH/DELETE fired twice (double click) -> one request

/**
 * api('/shop/jobs', { auth: 'shop' })
 * api('/billing/upi', { auth: 'shop', method: 'POST', form: formData })
 * api('/x', { raw: true }) -> returns the fetch Response (for files)
 * GET is retried automatically (network error / timeout / 502-504). Writes are never auto-retried.
 */
export function api(path, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  if (method === 'GET' || opts.raw) return apiOnce(path, opts, method);
  const key = `${method} ${path} ${opts.form ? 'form' : JSON.stringify(opts.body ?? '')}`;
  if (inflight.has(key)) return inflight.get(key);
  const p = apiOnce(path, opts, method).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function apiOnce(path, { body, form, auth = null, raw = false, signal } = {}, method = 'GET') {
  const headers = {};
  if (auth) {
    const t = tokens.get(auth);
    if (t) headers.Authorization = `Bearer ${t}`;
  }
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const attempts = method === 'GET' ? 3 : 1;
  let res;
  for (let i = 0; i < attempts; i += 1) {
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    signal?.addEventListener('abort', onAbort);
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    const done = form ? () => {} : slowNotice(); // uploads show their own progress bar
    let netErr = null;
    try {
      // eslint-disable-next-line no-await-in-loop
      res = await fetch(API_BASE + path, { method, headers, body: payload, signal: ctrl.signal });
    } catch (e) {
      if (signal?.aborted) throw e;
      netErr = e.name === 'AbortError'
        ? new ApiError('Request Timed Out. Please Try Again.', 0, 'TIMEOUT')
        : new ApiError('Network Error. Please Check Your Internet.', 0, 'NETWORK');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      done();
    }
    const status = netErr ? 0 : res.status;
    if (!netErr && status < 500) markOk();
    if (!RETRYABLE.has(status) || i === attempts - 1) {
      if (netErr) throw netErr;
      break;
    }
    // eslint-disable-next-line no-await-in-loop
    await sleep(1500 * (i + 1));
  }
  if (res.status === 401 && auth) {
    tokens.clear(auth);
    window.dispatchEvent(new CustomEvent('dp:logout', { detail: auth }));
  }
  if (raw && res.ok) return res;
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
  if (!res.ok) throw new ApiError(data?.error || (res.status >= 502 ? 'Connection Problem. Please Try Again In A Moment.' : `Request Failed (${res.status})`), res.status, data?.code);
  return data;
}

export function assetUrl(url) {
  if (!url) return '';
  return url.startsWith('/') ? RAW + url : url;
}

export async function downloadBlob(path, auth, fallbackName = 'download') {
  const res = await api(path, { auth, raw: true });
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') || '';
  const m = /filename\*=UTF-8''([^;]+)/i.exec(cd) || /filename="?([^";]+)"?/i.exec(cd);
  const name = m ? decodeURIComponent(m[1]) : fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
