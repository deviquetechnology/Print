import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import toast from 'react-hot-toast';
import { BellRing, Printer, FileText, Image as ImageIcon, FileType2, Plus, Trash2, Store, Clock, CheckCircle2, AlertTriangle, Copy, MapPin, Minus, UploadCloud, IndianRupee, Smartphone, BadgeCheck, Wallet, QrCode, Eye, Download, Sparkles } from 'lucide-react';
import { api, API_BASE, assetUrl, newIdempotencyKey } from '../lib/api';
import { browserNotify, ding } from '../lib/notify';
import { enablePush, isIos, isStandalone } from '../lib/push';
import { bytes, fileKind, inr } from '../lib/format';
import { countFilePages, pagesInRange, rateFor, round2, upiApps, servicesTotal } from '../lib/pricing';
import Spinner from '../components/Spinner';
import Modal from '../components/Modal';

/** Open / Closed / Busy + "~10 Min Wait" + timing. Shows only what the shop turned ON. */
function ShopOpenCard({ a }) {
  const [week, setWeek] = useState(false);
  if (!a) return null;
  const s = a.show || {};
  const parts = [];
  if (s.status || !a.open) parts.push('status');
  if (a.waitLabel) parts.push('wait');
  if (a.week) parts.push('week');
  if (!parts.length && !a.note) return null;
  const tone = !a.open ? 'bg-red-50 text-red-700 ring-red-100' : a.busy ? 'bg-amber-50 text-amber-800 ring-amber-100' : 'bg-emerald-50 text-emerald-700 ring-emerald-100';
  return (
    <div className="card p-4">
      <div className="flex flex-wrap items-center gap-2">
        {(s.status || !a.open) && (
          <span className={`chip ring-1 ${tone}`}>
            <span className={`h-2 w-2 rounded-full ${!a.open ? 'bg-red-500' : a.busy ? 'animate-pulse bg-amber-500' : 'animate-pulse bg-emerald-500'}`} />
            {!a.open ? 'Closed Now' : a.busy ? 'Open · Busy' : 'Open Now'}
          </span>
        )}
        {a.open && !s.status && a.busy && <span className="chip bg-amber-50 text-amber-800 ring-1 ring-amber-100">Busy</span>}
        {a.waitLabel && <span className="chip bg-brand-50 text-brand-700"><Clock size={12} /> {a.waitLabel}</span>}
      </div>
      {s.status && a.open && a.closesLabel && <p className="mt-2 text-xs text-ink-soft">Closes {a.closesLabel}</p>}
      {!a.open && a.opensLabel && <p className="mt-2 text-xs text-ink-soft">Opens {a.opensLabel}</p>}
      {s.status && a.open && !a.closesLabel && a.today && !a.week && <p className="mt-2 text-xs text-ink-soft">Today: {a.today}</p>}
      {a.note && <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-ink-soft">{a.note}</p>}
      {a.week && (
        <>
          <button type="button" className="mt-2 text-xs font-semibold text-brand-700" onClick={() => setWeek((v) => !v)}>{week ? 'Hide Timing' : 'Shop Timing'} ›</button>
          {week && (
            <div className="mt-2 divide-y divide-slate-100 text-xs">
              {a.week.map((d) => (
                <div key={d.day} className={`flex justify-between py-1.5 ${d.today ? 'font-bold text-ink' : 'text-ink-soft'}`}>
                  <span>{d.day}{d.today ? ' (Today)' : ''}</span><span className={d.label === 'Closed' ? 'text-red-600' : ''}>{d.label}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Bug #33: address + city without repeating the city ("Yamuna Nagar, HR, Yamuna Nagar") */
function shopAddress(shop) {
  const address = String(shop?.address || '').trim();
  const city = String(shop?.city || '').trim();
  if (!city) return address;
  if (!address) return city;
  return address.toLowerCase().includes(city.toLowerCase()) ? address : `${address}, ${city}`;
}

const DEFAULT_OPTS = { copies: 1, color: 'bw', sides: 'single', pageRange: '', paperSize: 'A4' };
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt,application/pdf,image/*,text/plain';
const RETENTION = [1, 6, 12, 24];

function Seg({ value, onChange, options }) {
  return (
    <div className="seg">
      {options.map(([v, l]) => (
        <button type="button" key={v} data-active={value === v} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

function FileIcon({ file }) {
  const k = fileKind(file.type, file.name);
  const Icon = k === 'pdf' ? FileText : k === 'image' ? ImageIcon : FileType2;
  return <div className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${k === 'pdf' ? 'bg-red-50 text-red-500' : k === 'image' ? 'bg-emerald-50 text-emerald-600' : 'bg-brand-50 text-brand-600'}`}><Icon size={20} /></div>;
}

function FilePreview({ file, onClose }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    setUrl('');
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  const extension = (file.name.split('.').pop() || '').toLowerCase();
  const isImage = file.type.startsWith('image/');
  const isPdf = file.type === 'application/pdf' || extension === 'pdf';
  const isText = file.type === 'text/plain' || extension === 'txt';
  const supported = isImage || isPdf || isText;

  return (
    <Modal open onClose={onClose} title={file.name} wide>
      {url && supported ? (
        isImage
          ? <img src={url} alt={file.name} className="mx-auto max-h-[70vh] max-w-full rounded-xl object-contain" />
          : <iframe src={url} title={`Preview: ${file.name}`} className="h-[70vh] w-full rounded-xl border border-slate-200" />
      ) : (
        <p className="rounded-xl bg-slate-50 p-5 text-sm text-ink-soft">
          {supported ? 'Preparing preview…' : 'Browser preview is not available for Word documents. Download the file to open it.'}
        </p>
      )}
      <div className="mt-4 flex justify-end">
        {url
          ? <a href={url} download={file.name} className="btn-outline"><Download size={16} /> Download File</a>
          : <button type="button" className="btn-outline" disabled><Download size={16} /> Download File</button>}
      </div>
    </Modal>
  );
}

/** Extra services from the shop's rate card (lamination, binding, spiral, photo prints, passport photos...) */
function ServicesPicker({ services, picked, onChange, showPrice }) {
  if (!services?.length) return null;
  const qty = (k) => picked[k] || 0;
  const setQty = (k, n) => onChange({ ...picked, [k]: Math.max(0, Math.min(500, n)) });
  return (
    <div className="card p-5">
      <h3 className="flex items-center gap-2 font-bold"><Sparkles size={17} className="text-brand-600" /> Extra Services</h3>
      <p className="mt-0.5 text-xs text-ink-mute">Add What You Need. Tell The Shop Which File In The Note If Needed.</p>
      <div className="mt-3 divide-y divide-slate-100">
        {services.map((s) => (
          <div key={s.key} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate font-semibold">{s.name}</p>
              <p className="text-xs text-ink-mute">{showPrice && s.price ? `${inr(s.price)} ` : ''}{s.unit}</p>
            </div>
            {qty(s.key) > 0 ? (
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" className="btn-outline btn-sm !px-2.5" aria-label={`Less ${s.name}`} onClick={() => setQty(s.key, qty(s.key) - 1)}>−</button>
                <input className="input w-14 py-1.5 text-center" inputMode="numeric" value={qty(s.key)} onChange={(e) => setQty(s.key, parseInt(e.target.value, 10) || 0)} aria-label={`${s.name} Quantity`} />
                <button type="button" className="btn-outline btn-sm !px-2.5" aria-label={`More ${s.name}`} onClick={() => setQty(s.key, qty(s.key) + 1)}>+</button>
              </div>
            ) : (
              <button type="button" className="btn-soft btn-sm shrink-0" onClick={() => setQty(s.key, 1)}>Add</button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Live estimate for one file (display only; the server recalculates) */
function estimate(item, pricing) {
  const info = item.pages;
  if (!pricing?.showPrice || !info || info.loading) return { pages: null, price: null, loading: !!info?.loading };
  if (pricing.printRates === false) return { pages: null, price: null }; // shop priced only services: page price at shop
  const pages = pagesInRange(info.totalPages, item.options.pageRange);
  if (pages === null) return { pages: null, price: null };
  return { pages, estimated: info.estimated, price: round2(pages * item.options.copies * rateFor(pricing, item.options)), rate: rateFor(pricing, item.options) };
}

function FileCard({ item, onChange, onRemove, onPreview, index, pricing }) {
  const o = item.options;
  const est = estimate(item, pricing);
  const set = (patch) => onChange({ ...item, options: { ...o, ...patch } });
  return (
    <motion.div layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} className="card p-4">
      <div className="flex items-center gap-3">
        <FileIcon file={item.file} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{index + 1}. {item.file.name}</p>
          <p className="text-xs text-ink-mute">
            {bytes(item.file.size)}
            {item.pages?.totalPages ? ` · ${item.pages.totalPages}${item.pages.estimated ? '~' : ''} Page${item.pages.totalPages > 1 ? 's' : ''}` : ''}
          </p>
        </div>
        <button type="button" className="btn-soft btn-sm shrink-0" onClick={() => onPreview(item.file)} aria-label={`Preview ${item.file.name}`}><Eye size={14} /> Preview</button>
        <button type="button" onClick={onRemove} className="rounded-lg p-2 text-ink-mute hover:bg-red-50 hover:text-red-500" aria-label="Remove"><Trash2 size={17} /></button>
      </div>
      <div className="mt-4 grid gap-3">
        <div className="flex items-center justify-between gap-3">
          <span className="label mb-0">Copies</span>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-outline h-9 w-9 p-0" onClick={() => set({ copies: Math.max(1, o.copies - 1) })}><Minus size={16} /></button>
            <input type="number" inputMode="numeric" min={1} max={500} value={o.copies}
              onChange={(e) => set({ copies: Math.min(500, Math.max(1, Number(e.target.value) || 1)) })}
              className="input h-9 w-16 px-2 text-center font-bold" />
            <button type="button" className="btn-outline h-9 w-9 p-0" onClick={() => set({ copies: Math.min(500, o.copies + 1) })}><Plus size={16} /></button>
          </div>
        </div>
        <Seg value={o.color} onChange={(v) => set({ color: v })} options={[['bw', 'Black & White'], ['color', 'Colour']]} />
        <Seg value={o.sides} onChange={(v) => set({ sides: v })} options={[['single', 'Single Side'], ['double', 'Both Sides']]} />
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Pages</label>
            <input className="input" placeholder="All, Or 1-3,5" value={o.pageRange} onChange={(e) => set({ pageRange: e.target.value.replace(/[^\d,\-\s]/g, '') })} />
          </div>
          <div>
            <label className="label">Paper</label>
            <select className="input" value={o.paperSize} onChange={(e) => set({ paperSize: e.target.value })}>
              {['A4', 'A3', 'Letter', 'Legal'].map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
        </div>
        {pricing?.showPrice && (
          <div className="flex items-center justify-between rounded-xl bg-brand-50/70 px-3 py-2 text-sm">
            {est.loading ? <span className="text-ink-mute">Counting Pages…</span> : est.price === null
              ? <span className="text-ink-soft">Price Confirmed At Shop</span>
              : <span className="text-ink-soft">{est.pages}{est.estimated ? '~' : ''} Page{est.pages > 1 ? 's' : ''} × {o.copies} × {inr(est.rate)}</span>}
            {est.price !== null && <span className="font-bold text-brand-700">{inr(est.price)}</span>}
          </div>
        )}
      </div>
    </motion.div>
  );
}

const isMobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (window.matchMedia?.('(pointer: coarse)').matches && window.innerWidth < 900);

/** Pay ₹X: UPI app buttons on phones, QR on desktop, then "I Have Paid" (UTR) or "Pay At Shop" */
function PayPanel({ order, data, onUpdate }) {
  const [utr, setUtr] = useState('');
  const [shot, setShot] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const pay = data.payment || {};
  const amount = data.amount;
  const mobile = isMobile();

  const send = async (method) => {
    if (method === 'upi' && !/^[A-Za-z0-9]{6,30}$/.test(utr.trim())) return toast.error('Enter The 12 Digit UTR / Transaction Id From Your UPI App');
    const fd = new FormData();
    fd.append('key', order.accessKey);
    fd.append('method', method);
    if (method === 'upi') fd.append('utr', utr.trim());
    if (method === 'upi' && shot) fd.append('screenshot', shot);
    setBusy(true);
    try {
      await api(`/public/jobs/${order.jobId}/payment`, { method: 'POST', form: fd });
      toast.success(method === 'upi' ? 'Thanks! Shop Will Verify Your Payment' : 'OK, Pay At The Counter');
      onUpdate();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
    return null;
  };

  if (pay.status === 'verified') {
    return <div className="card flex items-center gap-3 p-5 text-left"><BadgeCheck className="shrink-0 text-emerald-500" size={30} /><div><p className="font-bold">Payment Verified · {inr(amount)}</p><p className="text-sm text-ink-soft">Thank You! The Shop Has Received Your Payment.</p></div></div>;
  }
  if (pay.status === 'claimed') {
    return <div className="card flex items-center gap-3 p-5 text-left"><Clock className="shrink-0 text-amber-500" size={30} /><div><p className="font-bold">Payment Sent · {inr(amount)}</p><p className="text-sm text-ink-soft">UTR {pay.utr} · Waiting For The Shop To Verify.</p></div></div>;
  }
  if (pay.hidden) return null; // shop chose not to show the bill
  const pm = data.payMethods || { upiApp: true, qr: true, shopQr: true, cash: true };
  if (!pay.online) {
    if (!(amount > 0) || !data.showPrice) return null;
    return (
      <div className="card p-5 text-left">
        <p className="flex items-center gap-2 font-bold"><Wallet size={18} className="text-brand-600" /> Total {inr(amount)}{data.pricePartial ? ' + Word Files' : ''}</p>
        <p className="text-sm text-ink-soft">Please Pay At The Counter{data.pricePartial ? '. Word File Price Is Confirmed At The Shop.' : '.'}</p>
      </div>
    );
  }
  const apps = upiApps(pay.upi);
  const downloadQr = () => {
    const a = document.createElement('a');
    a.href = pay.upi.qrDataUrl;
    a.download = `Pay-${inr(amount).replace(/[^0-9.]/g, '')}-Token${order.token}.png`;
    a.click();
  };
  // Personal UPI ids: the app button (upi:// link with amount from a website) triggers the bank's
  // "risky payment" warning and gets declined. Show it only for business/merchant UPI ids.
  const showApps = pm.upiApp && mobile && data.upiMerchant;
  const copyUpi = async () => { try { await navigator.clipboard.writeText(pay.upi.pa); toast.success('UPI ID Copied'); } catch { toast.error(pay.upi.pa); } };
  const showQr = pm.qr && pay.upi.qrDataUrl;
  const showShopQr = pm.shopQr && pay.upi.shopQrUrl;
  return (
    <div className="card p-5 text-left" id="pay">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-bold">Pay {inr(amount)}</h3>
        {pay.status === 'at_shop' && <span className="chip bg-brand-50 text-brand-700">Paying At Shop</span>}
      </div>
      <p className="text-sm text-ink-soft">To {pay.upi.pn} · {pay.upi.pa} <button type="button" className="ml-1 font-semibold text-brand-600 underline" onClick={copyUpi}>Copy</button></p>
      {mobile && !data.upiMerchant && (
        <p className="mt-2 rounded-xl bg-amber-50 p-2 text-xs text-amber-800">Open GPay / PhonePe / Paytm → Scan → Upload The QR From Gallery, Or Pay To The UPI ID Above And Enter {inr(amount)}.</p>
      )}

      {showApps && (
        <div className="mt-4 grid gap-2">
          {apps.map((a) => (
            <a key={a.id} href={a.href} className={a.primary ? 'btn-primary btn-lg w-full' : 'btn-outline w-full'}>
              {a.primary ? <Smartphone size={18} /> : null} {a.label}
            </a>
          ))}
          <p className="text-center text-xs text-ink-mute">Amount And Note (Token{order.token}) Are Filled Automatically.</p>
        </div>
      )}
      {(showQr || showShopQr) && (
        <div className={`mt-4 grid gap-4 ${showQr && showShopQr ? 'sm:grid-cols-2' : ''}`}>
          {showQr && (
            <div className="text-center">
              <img src={pay.upi.qrDataUrl} alt="UPI QR" className="mx-auto h-44 w-44 rounded-xl border border-slate-100" />
              <p className="mt-1 text-xs font-semibold text-ink-soft">Scan With Any UPI App · {inr(amount)}</p>
              <button type="button" className="btn-outline btn-sm mx-auto mt-2 flex" onClick={downloadQr}><Download size={14} /> Download QR</button>
              {mobile && <p className="mt-1 text-[11px] text-ink-mute">Download, Then Open GPay / PhonePe → Scan → Upload From Gallery.</p>}
            </div>
          )}
          {showShopQr && (
            <div className="text-center">
              <img src={assetUrl(pay.upi.shopQrUrl)} alt="Shop UPI QR" className="mx-auto h-44 w-44 rounded-xl border border-slate-100 object-contain" />
              <p className="mt-1 text-xs font-semibold text-ink-soft">Shop QR (Enter {inr(amount)})</p>
            </div>
          )}
        </div>
      )}
      {!showApps && !showQr && !showShopQr && pm.upiApp && (
        <div className="mt-4 rounded-2xl bg-slate-50 p-3 text-sm">Open Any UPI App On Your Phone And Pay {inr(amount)} To <b>{pay.upi.pa}</b> With Note Token{order.token}.</div>
      )}

      {!showForm ? (
        <div className={`mt-4 grid gap-2 ${pm.cash ? 'grid-cols-2' : 'grid-cols-1'}`}>
          <button type="button" className="btn-soft" onClick={() => setShowForm(true)}><BadgeCheck size={16} /> I Have Paid</button>
          {pm.cash && <button type="button" className="btn-outline" disabled={busy || pay.status === 'at_shop'} onClick={() => send('shop')}><Wallet size={16} /> Pay At Shop</button>}
        </div>
      ) : (
        <div className="mt-4 space-y-3 rounded-2xl bg-slate-50 p-4">
          <div>
            <label className="label">UTR / Transaction Id</label>
            <input className="input font-mono" inputMode="numeric" maxLength={30} placeholder="12 Digit UTR From Your UPI App" value={utr} onChange={(e) => setUtr(e.target.value.replace(/[^A-Za-z0-9]/g, ''))} />
          </div>
          <div>
            <label className="label">Payment Screenshot (Optional)</label>
            <input type="file" accept="image/png,image/jpeg,image/webp" className="block w-full text-sm" onChange={(e) => setShot(e.target.files?.[0] || null)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-outline" onClick={() => setShowForm(false)}>Back</button>
            <button type="button" className="btn-primary" disabled={busy} onClick={() => send('upi')}>{busy ? 'Sending…' : 'Submit'}</button>
          </div>
        </div>
      )}
      <p className="mt-3 text-[11px] text-ink-mute">Payment Goes Directly To The Shop. The Shop Verifies It — Online Payments Are Not Auto Confirmed.</p>
    </div>
  );
}

const STALL_MS = 90000; // no upload progress / no answer for 90s -> abort and retry

function uploadOnce(url, form, idemKey, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('Idempotency-Key', idemKey);
    let stall;
    const arm = () => { clearTimeout(stall); stall = setTimeout(() => xhr.abort(), STALL_MS); };
    const fail = (msg, retry, status = 0) => { clearTimeout(stall); const e = new Error(msg); e.retry = retry; e.status = status; reject(e); };
    xhr.upload.onprogress = (e) => { arm(); if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100))); };
    xhr.upload.onload = () => { arm(); onProgress(100); };
    xhr.onload = () => {
      clearTimeout(stall);
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data);
      const retry = xhr.status >= 502 || xhr.status === 0 || ['IDEMPOTENCY_RETRY', 'IDEMPOTENCY_IN_PROGRESS', 'STORAGE_ERROR', 'ABORTED'].includes(data.code);
      return fail(data.error || (xhr.status >= 502 ? 'Connection Problem. Retrying…' : 'Upload Failed. Please Try Again.'), retry, xhr.status);
    };
    xhr.onerror = () => fail('Network Error. Please Check Your Internet.', true);
    xhr.onabort = () => fail('Server Is Taking Too Long.', true);
    arm();
    xhr.send(form);
  });
}

/** Same Idempotency-Key on every retry -> the server creates the job only once. */
async function uploadWithRetry(url, form, idemKey, onProgress, onRetry) {
  const MAX = 4;
  for (let i = 1; ; i += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await uploadOnce(url, form, idemKey, onProgress);
    } catch (e) {
      if (!e.retry || i >= MAX) throw e;
      onRetry(i, e);
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
}

/** Wakes a sleeping Render instance before the big upload. */
async function wakeServer(onSlow) {
  const t = setTimeout(onSlow, 3000);
  try { await api('/health'); } catch { /* upload retry handles it */ } finally { clearTimeout(t); }
}

function Success({ order, onNew }) {
  const [data, setData] = useState(order);
  const [tick, setTick] = useState(0);
  const [live, setLive] = useState(false);
  const [flash, setFlash] = useState(null); // last live message from the shop
  const status = data.status || 'pending';
  const liveRef = useRef(false);
  liveRef.current = live;
  useEffect(() => {
    let alive = true;
    const poll = () => api(`/public/jobs/${order.jobId}?key=${order.accessKey}`).then((d) => alive && setData((x) => ({ ...x, ...d }))).catch(() => {});
    poll();
    // fallback only while live is down (a live connect/disconnect does not trigger an extra fetch)
    const t = setInterval(() => { if (!liveRef.current) poll(); }, 10000);
    return () => { alive = false; clearInterval(t); };
  }, [order, tick]);

  // Real-time: shop clicks Print / Done / changes price -> this page updates instantly.
  // socket.io is loaded only here, after the order exists (not while the customer picks files).
  useEffect(() => {
    let dead = false;
    let cleanup = () => {};
    import('../lib/socket').then(({ connectSocket }) => {
      if (dead) return;
      const sock = connectSocket({ jobId: order.jobId, key: order.accessKey });
      sock.on('connect', () => setLive(true));
      sock.on('disconnect', () => setLive(false));
      sock.on('job:status', (e) => {
        ding();
        if (navigator.vibrate) navigator.vibrate([180, 80, 180]);
        const title = e.status === 'printed' ? `Token #${e.token} Printed!` : `Token #${e.token}`;
        setFlash({ status: e.status, text: e.message });
        if (!browserNotify(title, e.message, { tag: `job-${order.jobId}` }) || !document.hidden) toast.success(e.message, { icon: e.status === 'printed' ? '🖨️' : '✅', duration: 7000 });
        setTick((n) => n + 1);
        if (e.status === 'printed') setTimeout(() => document.getElementById('pay')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 1200);
      });
      sock.on('job:updated', (e) => {
        if (e.what === 'price' && e.amount > 0) toast(`Shop Updated Your Total: ${inr(e.amount)}`, { icon: '💰' });
        if (e.what === 'payment' && e.payment === 'verified') toast.success('Payment Verified By Shop. Thank You!');
        setTick((n) => n + 1);
      });
      const onVisible = () => { if (!document.hidden) { setTick((n) => n + 1); if (!sock.connected) sock.connect(); } };
      document.addEventListener('visibilitychange', onVisible);
      cleanup = () => { document.removeEventListener('visibilitychange', onVisible); sock.disconnect(); };
    }).catch(() => {});
    return () => { dead = true; cleanup(); };
  }, [order]);

  // "Notify Me When Printed": needs a tap (browsers block permission popups without one)
  const notifyKey = `dp_push_job_${order.jobId}`;
  const [notify, setNotify] = useState(() => localStorage.getItem(notifyKey) || '');
  const turnOnNotify = async () => {
    try {
      const r = await enablePush({ jobId: order.jobId, key: order.accessKey });
      if (r === 'on' || r === 'local-only') { localStorage.setItem(notifyKey, 'on'); setNotify('on'); toast.success(r === 'on' ? 'Done! We Will Notify You Even If You Lock Your Phone.' : 'Done! Keep This Page Open For The Alert.'); }
      else if (r === 'denied') toast.error('Notifications Are Blocked. Tap The 🔒 Icon Near The Address Bar → Allow Notifications.', { duration: 8000 });
      else if (r === 'ios-install') toast('iPhone: Keep This Page Open, We Will Ring Here When Printed.', { icon: '📲', duration: 7000 });
      else toast('Keep This Page Open, We Will Ring Here When Printed.', { icon: '🔔' });
    } catch (e) { toast.error(e.message); }
  };
  const label = { pending: 'Waiting For Print', printed: 'Printed', done: 'Completed', expired: 'Expired', deleted: 'Removed By Shop' }[status] || status;
  return (
    <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="card p-7 text-center">
      <CheckCircle2 className="mx-auto text-emerald-500" size={52} />
      <h2 className="mt-3 text-xl font-bold">Files Sent To {order.shopName}</h2>
      <p className="mt-1 text-sm text-ink-soft">Tell This Token Number At The Counter</p>
      <div className="mx-auto mt-5 w-fit rounded-3xl bg-brand-600 px-10 py-6 text-white shadow-lift">
        <p className="text-xs font-semibold uppercase tracking-widest text-brand-100">Token</p>
        <p className="font-display text-6xl font-extrabold">#{order.token}</p>
      </div>
      <AnimatePresence>
        {flash && (flash.status === 'printed' || flash.status === 'done') && (
          <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
            className="mx-auto mt-5 flex max-w-sm items-center gap-3 rounded-2xl bg-emerald-50 p-4 text-left ring-1 ring-emerald-200">
            <Printer className="shrink-0 text-emerald-600" size={26} />
            <p className="text-sm font-semibold text-emerald-800">{flash.text}</p>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-sm">
        <span className={`chip ${status === 'printed' || status === 'done' ? 'bg-emerald-50 text-emerald-700' : 'bg-brand-50 text-brand-700'}`}>{label}</span>
        <span className={`chip ${live ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-ink-mute'}`}><BellRing size={12} /> {live ? 'Live Updates On' : 'Connecting…'}</span>
        <span className="chip bg-slate-100 text-ink-soft"><Clock size={12} /> Auto Delete: {new Date(order.expiresAt).toLocaleString('en-IN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' })}</span>
      </div>
      {status === 'pending' && notify !== 'on' && (
        <button type="button" className="btn-primary mx-auto mt-5 flex" onClick={turnOnNotify}>
          <BellRing size={16} /> Notify Me When Printed
        </button>
      )}
      {status === 'pending' && notify !== 'on' && isIos() && !isStandalone() && <p className="mt-1 text-[11px] text-ink-mute">iPhone: Alert Works While This Page Is Open.</p>}
      {data.showPrice && data.breakdown?.length > 0 && (
        <div className="mx-auto mt-5 max-w-xs space-y-1 text-left text-sm">
          {data.breakdown.map((b, i) => (
            <div key={i} className="flex justify-between gap-3 text-ink-soft">
              <span className="truncate">{b.name}{b.pages ? ` · ${b.pages}${b.pagesEstimated ? '~' : ''}p × ${b.copies}` : ''}</span>
              <span className="shrink-0 font-semibold text-ink">{b.price === null ? 'At Shop' : inr(b.price)}</span>
            </div>
          ))}
          {(data.services || []).map((s, i) => (
            <div key={`s${i}`} className="flex justify-between gap-3 text-ink-soft">
              <span className="truncate">{s.name} × {s.qty}</span>
              <span className="shrink-0 font-semibold text-ink">{s.price !== undefined ? inr(s.price) : ''}</span>
            </div>
          ))}
          <div className="flex justify-between border-t border-slate-100 pt-1 font-bold"><span>Total</span><span>{inr(data.amount)}{data.pricePartial ? ' +' : ''}</span></div>
        </div>
      )}
      {!(data.showPrice && data.breakdown?.length > 0) && data.services?.length > 0 && (
        <p className="mx-auto mt-4 max-w-xs text-sm text-ink-soft">Extra Services: {data.services.map((s) => `${s.name} × ${s.qty}`).join(', ')}</p>
      )}
      {data.payment?.afterPrint && (
        <div className="mx-auto mt-5 flex max-w-sm items-center gap-3 rounded-2xl bg-slate-50 p-4 text-left ring-1 ring-slate-200">
          <Wallet className="shrink-0 text-brand-600" size={24} />
          <p className="text-sm text-ink-soft">The Shop Will Show Your Total And Payment Option Here As Soon As Your Files Are Printed. Keep This Page Open.</p>
        </div>
      )}
      <div className="mt-5"><PayPanel order={order} data={data} onUpdate={() => setTick((n) => n + 1)} /></div>
      <button type="button" className="btn-soft mt-6 w-full" onClick={onNew}>Upload More Files</button>
    </motion.div>
  );
}

export default function UploadPage() {
  const { slug } = useParams();
  const inputRef = useRef(null);
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [items, setItems] = useState([]);
  const [previewFile, setPreviewFile] = useState(null);
  const [form, setForm] = useState({ customerName: '', customerPhone: '', note: '', retentionHours: 24 });
  const [picked, setPicked] = useState({}); // extra services { key: qty }
  const [progress, setProgress] = useState(null);
  const [phase, setPhase] = useState('');
  const sendingRef = useRef(false); // blocks double / triple taps before React re-renders
  const idemRef = useRef(null); // one key per set of files, reused by retries
  const [order, setOrder] = useState(() => {
    try { return JSON.parse(localStorage.getItem(`dp_order_${slug}`)); } catch { return null; }
  });

  useEffect(() => {
    api(`/public/shops/${slug}`).then(setInfo).catch((e) => setError(e.status === 404 ? 'Shop Not Found' : e.message));
    // open / busy / wait can change while the customer is on the page
    const t = setInterval(() => { if (!document.hidden) api(`/public/shops/${slug}`).then(setInfo).catch(() => {}); }, 60000);
    return () => clearInterval(t);
  }, [slug]);

  const maxMb = info?.limits?.maxFileMb || 25;
  const maxFiles = info?.limits?.maxFiles || 10;

  const addFiles = (list) => {
    const arr = Array.from(list || []);
    const next = [...items];
    for (const f of arr) {
      if (next.length >= maxFiles) { toast.error(`Max ${maxFiles} Files`); break; }
      if (f.size > maxMb * 1048576) { toast.error(`${f.name} Is Bigger Than ${maxMb} MB`); continue; }
      if (!/\.(pdf|jpe?g|png|webp|docx?|txt)$/i.test(f.name)) { toast.error(`${f.name}: Only PDF, Photo, Word Or Text`); continue; }
      const id = `${f.name}-${f.size}-${Math.random()}`;
      next.push({ id, file: f, options: { ...(next[0]?.options || DEFAULT_OPTS) }, pages: { loading: true } });
      // count pages in the browser for the live price (the server counts again)
      countFilePages(f).then((pages) => setItems((list) => list.map((x) => (x.id === id ? { ...x, pages } : x))));
    }
    setItems(next);
  };
  useEffect(() => { if (!sendingRef.current) idemRef.current = null; }, [items, picked]); // files / options / services changed -> new order
  // shop chose "payment after print": no price on the upload page, it appears after printing
  const pricing = info?.pricing?.paymentWhen === 'after_print' ? { ...info.pricing, showPrice: false } : info?.pricing;
  const estimates = items.map((it) => estimate(it, pricing));
  const shopServices = info?.pricing?.services || [];
  const pickedList = shopServices.filter((s) => picked[s.key] > 0).map((s) => ({ key: s.key, qty: picked[s.key], name: s.name, price: s.price }));
  const svcTotal = servicesTotal(pickedList, shopServices);
  const knownTotal = round2(estimates.reduce((sum, e) => sum + (e.price || 0), 0) + (pricing?.showPrice ? svcTotal : 0));
  const unknown = estimates.some((e) => e.price === null && !e.loading);
  const counting = estimates.some((e) => e.loading);

  const submit = async (e) => {
    e.preventDefault();
    if (sendingRef.current) return;
    if (!items.length) return toast.error('Please Add At Least One File');
    if (form.customerPhone && !/^(\+?91)?[6-9]\d{9}$/.test(form.customerPhone.replace(/\s/g, ''))) return toast.error('Enter A Valid Mobile Number');
    sendingRef.current = true;
    if (!idemRef.current) idemRef.current = newIdempotencyKey();
    const fd = new FormData();
    items.forEach((it) => fd.append('files', it.file));
    fd.append('options', JSON.stringify(items.map((it) => it.options)));
    fd.append('services', JSON.stringify(pickedList.map(({ key, qty }) => ({ key, qty }))));
    Object.entries(form).forEach(([k, v]) => fd.append(k, String(v)));
    setProgress(0);
    setPhase('Connecting…');
    try {
      await wakeServer(() => setPhase('Connecting… Please Wait'));
      setPhase('');
      const d = await uploadWithRetry(`${API_BASE}/public/shops/${slug}/jobs`, fd, idemRef.current, (p) => { setProgress(p); setPhase(p >= 100 ? 'Saving Your Order…' : ''); }, (n) => setPhase(`Connection Problem. Retrying (${n})…`));
      idemRef.current = null;
      setOrder(d);
      localStorage.setItem(`dp_order_${slug}`, JSON.stringify(d));
      setItems([]);
      setPicked({});
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      toast.error(err.message);
    } finally {
      sendingRef.current = false;
      setProgress(null);
      setPhase('');
    }
  };

  if (error) {
    return (
      <div className="grid min-h-screen place-items-center px-6 text-center">
        <div><AlertTriangle className="mx-auto text-amber-500" size={44} /><h1 className="mt-3 text-xl font-bold">{error}</h1><p className="mt-1 text-sm text-ink-soft">Please Scan The QR Code At The Shop Again.</p></div>
      </div>
    );
  }
  if (!info) return <Spinner full />;

  return (
    <div className="min-h-screen bg-gradient-to-b from-brand-50 to-white pb-32">
      <header className="bg-brand-600 px-4 pb-14 pt-6 text-white">
        <div className="mx-auto flex max-w-md items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-white/15"><Store size={24} /></div>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold">{info.shop.name}</h1>
            {(info.shop.address || info.shop.city) && <p className="flex items-start gap-1 text-xs leading-snug text-brand-100 line-clamp-2"><MapPin size={12} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{shopAddress(info.shop)}</span></p>}
          </div>
        </div>
      </header>

      <main className="mx-auto -mt-9 max-w-md space-y-4 px-4">
        {info.active && !order && <ShopOpenCard a={info.availability} />}
        {!info.active ? (
          <div className="card p-7 text-center">
            <AlertTriangle className="mx-auto text-amber-500" size={44} />
            <h2 className="mt-3 text-xl font-bold">Shop Not Active</h2>
            <p className="mt-1 text-sm text-ink-soft">This Shop Is Not Accepting Online Uploads Right Now. Please Contact The Shop Counter.</p>
          </div>
        ) : !order && info.availability && !info.availability.acceptsUploads ? (
          <div className="card p-7 text-center">
            <Clock className="mx-auto text-red-500" size={44} />
            <h2 className="mt-3 text-xl font-bold">Shop Is Closed Now</h2>
            <p className="mt-1 text-sm text-ink-soft">{info.availability.opensLabel ? `Opens ${info.availability.opensLabel}. ` : ''}Please Upload Your Files When The Shop Is Open.</p>
          </div>
        ) : order ? (
          <Success order={order} onNew={() => { setOrder(null); localStorage.removeItem(`dp_order_${slug}`); }} />
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="card p-5">
              <h2 className="font-bold">Upload Your Files</h2>
              <p className="text-xs text-ink-mute">PDF, Photos, Word Or Text · Max {maxMb} MB Each · Up To {maxFiles} Files</p>
              <button type="button" onClick={() => inputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}
                className="mt-4 flex w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed border-brand-200 bg-brand-50/60 px-4 py-8 text-brand-700 transition hover:border-brand-400">
                <UploadCloud size={34} />
                <span className="mt-2 font-semibold">{items.length ? 'Add More Files' : 'Tap To Choose Files'}</span>
              </button>
              <input ref={inputRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
            </div>

            <AnimatePresence>
              {items.map((it, i) => (
                <FileCard key={it.id} index={i} item={it} pricing={pricing}
                  onChange={(n) => setItems(items.map((x) => (x.id === it.id ? n : x)))}
                  onPreview={setPreviewFile}
                  onRemove={() => setItems(items.filter((x) => x.id !== it.id))} />
              ))}
            </AnimatePresence>
            {items.length > 1 && (
              <button type="button" className="btn-soft w-full" onClick={() => setItems(items.map((x) => ({ ...x, options: { ...items[0].options } })))}>
                <Copy size={15} /> Apply File 1 Settings To All
              </button>
            )}

            <ServicesPicker services={shopServices} picked={picked} onChange={setPicked} showPrice={!!pricing?.showPrice} />

            {pricing?.showPrice && items.length > 0 && (
              <div className="card p-5">
                <h3 className="flex items-center gap-2 font-bold"><IndianRupee size={17} className="text-brand-600" /> Price Estimate</h3>
                <div className="mt-3 space-y-1.5 text-sm">
                  {items.map((it, i) => (
                    <div key={it.id} className="flex justify-between gap-3">
                      <span className="truncate text-ink-soft">{i + 1}. {it.file.name}</span>
                      <span className="shrink-0 font-semibold">{estimates[i].loading ? '…' : estimates[i].price === null ? 'At Shop' : inr(estimates[i].price)}</span>
                    </div>
                  ))}
                  {pickedList.map((s) => (
                    <div key={s.key} className="flex justify-between gap-3">
                      <span className="truncate text-ink-soft">{s.name} × {s.qty}</span>
                      <span className="shrink-0 font-semibold">{inr(round2((s.price || 0) * s.qty))}</span>
                    </div>
                  ))}
                  <div className="flex justify-between border-t border-slate-100 pt-2 text-base font-extrabold"><span>Total</span><span className="text-brand-700">{inr(knownTotal)}{unknown ? ' +' : ''}</span></div>
                </div>
                {unknown && <p className="mt-2 text-xs text-ink-mute">{pricing.printRates === false ? 'Page Price Is Confirmed At The Shop.' : 'Word File Price Is Confirmed At The Shop.'}</p>}
                <p className="mt-1 text-xs text-ink-mute">Final Price Is Calculated By The Shop System.{pricing.acceptUpi ? ' You Can Pay By UPI After Sending.' : ''}</p>
              </div>
            )}

            <div className="card space-y-4 p-5">
              <p className="text-xs text-ink-mute">Files Are Deleted Automatically After 15 Minutes.</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Name (Optional)</label>
                  <input className="input" maxLength={60} value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} placeholder="Your Name" />
                </div>
                <div>
                  <label className="label">Phone (Optional)</label>
                  <input className="input" inputMode="tel" maxLength={14} value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} placeholder="98XXXXXXXX" />
                </div>
              </div>
              <div>
                <label className="label">Note For Shop (Optional)</label>
                <textarea className="input min-h-[72px]" maxLength={500} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="E.g. Spiral Binding, Staple" />
              </div>
            </div>

            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-100 bg-white/90 p-4 backdrop-blur-xl [padding-bottom:max(1rem,env(safe-area-inset-bottom))]">
              <div className="mx-auto max-w-md">
                {progress !== null && (
                  <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-brand-100"><div className="h-full bg-brand-600 transition-all" style={{ width: `${progress}%` }} /></div>
                )}
                {phase && <p className="mb-2 text-center text-xs font-semibold text-brand-700" aria-live="polite">{phase}</p>}
                <button className="btn-primary btn-lg w-full" disabled={progress !== null || !items.length} aria-busy={progress !== null}>
                  {progress !== null ? (progress >= 100 ? 'Saving…' : `Uploading ${progress}%…`) : `Send ${items.length || ''} File${items.length === 1 ? '' : 's'} To Shop${pricing?.showPrice && items.length && !counting && knownTotal > 0 ? ` · ${inr(knownTotal)}${unknown ? '+' : ''}` : ''}`}
                </button>
              </div>
            </div>
          </form>
        )}
        <p className="pt-2 text-center text-[11px] text-ink-mute">Powered By Devique Print · Devique Technology</p>
      </main>
      {previewFile && <FilePreview file={previewFile} onClose={() => setPreviewFile(null)} />}
    </div>
  );
}
