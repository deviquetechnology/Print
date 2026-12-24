import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import toast from 'react-hot-toast';
import { FileText, Image as ImageIcon, FileType2, Plus, Trash2, Store, Clock, CheckCircle2, AlertTriangle, Copy, MapPin, Minus, UploadCloud } from 'lucide-react';
import { api, API_BASE } from '../lib/api';
import { bytes, fileKind } from '../lib/format';
import Spinner from '../components/Spinner';

const DEFAULT_OPTS = { copies: 1, color: 'bw', sides: 'single', pageRange: '', paperSize: 'A4' };
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,application/pdf,image/*';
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

function FileCard({ item, onChange, onRemove, index }) {
  const o = item.options;
  const set = (patch) => onChange({ ...item, options: { ...o, ...patch } });
  return (
    <motion.div layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} className="card p-4">
      <div className="flex items-center gap-3">
        <FileIcon file={item.file} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{index + 1}. {item.file.name}</p>
          <p className="text-xs text-ink-mute">{bytes(item.file.size)}</p>
        </div>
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
              {['A4', 'A3', 'A5', 'Letter', 'Legal'].map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

function uploadWithProgress(url, form, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new Error(data.error || 'Upload Failed. Please Try Again.'));
    };
    xhr.onerror = () => reject(new Error('Network Error. Please Check Your Internet.'));
    xhr.send(form);
  });
}

function Success({ order, onNew }) {
  const [status, setStatus] = useState('pending');
  useEffect(() => {
    let alive = true;
    const poll = () => api(`/public/jobs/${order.jobId}?key=${order.accessKey}`).then((d) => alive && setStatus(d.status)).catch(() => {});
    poll();
    const t = setInterval(poll, 10000);
    return () => { alive = false; clearInterval(t); };
  }, [order]);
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
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-sm">
        <span className="chip bg-brand-50 text-brand-700">{label}</span>
        <span className="chip bg-slate-100 text-ink-soft"><Clock size={12} /> Auto Delete: {new Date(order.expiresAt).toLocaleString('en-IN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' })}</span>
      </div>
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
  const [form, setForm] = useState({ customerName: '', customerPhone: '', note: '', retentionHours: 24 });
  const [progress, setProgress] = useState(null);
  const [order, setOrder] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(`dp_order_${slug}`)); } catch { return null; }
  });

  useEffect(() => {
    api(`/public/shops/${slug}`).then(setInfo).catch((e) => setError(e.status === 404 ? 'Shop Not Found' : e.message));
  }, [slug]);

  const maxMb = info?.limits?.maxFileMb || 25;
  const maxFiles = info?.limits?.maxFiles || 10;

  const addFiles = (list) => {
    const arr = Array.from(list || []);
    const next = [...items];
    for (const f of arr) {
      if (next.length >= maxFiles) { toast.error(`Max ${maxFiles} Files`); break; }
      if (f.size > maxMb * 1048576) { toast.error(`${f.name} Is Bigger Than ${maxMb} MB`); continue; }
      if (!/\.(pdf|jpe?g|png|webp|docx?)$/i.test(f.name)) { toast.error(`${f.name}: Only PDF, Photo Or Word`); continue; }
      next.push({ id: `${f.name}-${f.size}-${Math.random()}`, file: f, options: { ...(next[0]?.options || DEFAULT_OPTS) } });
    }
    setItems(next);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!items.length) return toast.error('Please Add At Least One File');
    if (form.customerPhone && !/^(\+?91)?[6-9]\d{9}$/.test(form.customerPhone.replace(/\s/g, ''))) return toast.error('Enter A Valid Mobile Number');
    const fd = new FormData();
    items.forEach((it) => fd.append('files', it.file));
    fd.append('options', JSON.stringify(items.map((it) => it.options)));
    Object.entries(form).forEach(([k, v]) => fd.append(k, String(v)));
    setProgress(0);
    try {
      const d = await uploadWithProgress(`${API_BASE}/public/shops/${slug}/jobs`, fd, setProgress);
      setOrder(d);
      sessionStorage.setItem(`dp_order_${slug}`, JSON.stringify(d));
      setItems([]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setProgress(null);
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
            {(info.shop.address || info.shop.city) && <p className="flex items-center gap-1 truncate text-xs text-brand-100"><MapPin size={12} /> {[info.shop.address, info.shop.city].filter(Boolean).join(', ')}</p>}
          </div>
        </div>
      </header>

      <main className="mx-auto -mt-9 max-w-md space-y-4 px-4">
        {!info.active ? (
          <div className="card p-7 text-center">
            <AlertTriangle className="mx-auto text-amber-500" size={44} />
            <h2 className="mt-3 text-xl font-bold">Shop Not Active</h2>
            <p className="mt-1 text-sm text-ink-soft">This Shop Is Not Accepting Online Uploads Right Now. Please Contact The Shop Counter.</p>
          </div>
        ) : order ? (
          <Success order={order} onNew={() => { setOrder(null); sessionStorage.removeItem(`dp_order_${slug}`); }} />
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="card p-5">
              <h2 className="font-bold">Upload Your Files</h2>
              <p className="text-xs text-ink-mute">PDF, Photos Or Word · Max {maxMb} MB Each · Up To {maxFiles} Files</p>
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
                <FileCard key={it.id} index={i} item={it}
                  onChange={(n) => setItems(items.map((x) => (x.id === it.id ? n : x)))}
                  onRemove={() => setItems(items.filter((x) => x.id !== it.id))} />
              ))}
            </AnimatePresence>
            {items.length > 1 && (
              <button type="button" className="btn-soft w-full" onClick={() => setItems(items.map((x) => ({ ...x, options: { ...items[0].options } })))}>
                <Copy size={15} /> Apply File 1 Settings To All
              </button>
            )}

            <div className="card space-y-4 p-5">
              <div>
                <label className="label">Keep File For</label>
                <div className="seg">
                  {RETENTION.map((h) => (
                    <button type="button" key={h} data-active={form.retentionHours === h} onClick={() => setForm({ ...form, retentionHours: h })}>
                      {h === 24 ? '1 Day' : `${h} Hr`}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-ink-mute">Files Are Deleted Automatically After This Time.</p>
              </div>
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
                <button className="btn-primary btn-lg w-full" disabled={progress !== null || !items.length}>
                  {progress !== null ? `Uploading ${progress}%…` : `Send ${items.length || ''} File${items.length === 1 ? '' : 's'} To Shop`}
                </button>
              </div>
            </div>
          </form>
        )}
        <p className="pt-2 text-center text-[11px] text-ink-mute">Powered By Devique Print · Devique Technology</p>
      </main>
    </div>
  );
}
