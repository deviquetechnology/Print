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

/**
 * api('/shop/jobs', { auth: 'shop' })
 * api('/billing/upi', { auth: 'shop', method: 'POST', form: formData })
 * api('/x', { raw: true }) -> returns the fetch Response (for files)
 */
export async function api(path, { method = 'GET', body, form, auth = null, raw = false, signal } = {}) {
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
  let res;
  try {
    res = await fetch(API_BASE + path, { method, headers, body: payload, signal });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError('Network Error. Please Check Your Internet.', 0, 'NETWORK');
  }
  if (res.status === 401 && auth) {
    tokens.clear(auth);
    window.dispatchEvent(new CustomEvent('dp:logout', { detail: auth }));
  }
  if (raw && res.ok) return res;
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(data?.error || `Request Failed (${res.status})`, res.status, data?.code);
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
