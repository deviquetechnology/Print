// App-styled replacement for window.confirm / window.prompt.
//   if (!(await confirmDialog({ title: 'Delete Job #4?', message: '...', tone: 'danger', confirmText: 'Delete' }))) return;
//   const r = await askDialog({ title: 'Suspend Shop', input: { label: 'Reason' }, checkbox: { label: 'Sign Out', defaultChecked: true } });
//   r === null -> cancelled, else { value, checked }
// <DialogHost /> is mounted once in main.jsx.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, ShieldAlert, Trash2, Info, CheckCircle2, X } from 'lucide-react';

let push = null;
const queue = [];

function open(opts) {
  return new Promise((resolve) => {
    const item = { ...opts, resolve, id: Math.random().toString(36).slice(2) };
    if (push) push(item);
    else queue.push(item);
  });
}

export const confirmDialog = (opts) => open({ ...opts, kind: 'confirm' }).then((r) => !!r);
export const askDialog = (opts) => open({ ...opts, kind: 'ask' });

const TONES = {
  danger: { ring: 'bg-red-50 text-red-600', btn: 'bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-200', Icon: Trash2 },
  warning: { ring: 'bg-amber-50 text-amber-600', btn: 'bg-amber-500 text-white hover:bg-amber-600 focus-visible:ring-amber-200', Icon: AlertTriangle },
  security: { ring: 'bg-violet-50 text-violet-600', btn: 'bg-ink text-white hover:bg-brand-950 focus-visible:ring-slate-300', Icon: ShieldAlert },
  success: { ring: 'bg-emerald-50 text-emerald-600', btn: 'bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:ring-emerald-200', Icon: CheckCircle2 },
  primary: { ring: 'bg-brand-50 text-brand-600', btn: 'bg-brand-600 text-white hover:bg-brand-700 focus-visible:ring-brand-200', Icon: Info },
};

function Dialog({ item, onDone }) {
  const tone = TONES[item.tone] || TONES.primary;
  const Icon = item.icon || tone.Icon;
  const [value, setValue] = useState(item.input?.defaultValue || '');
  const [checked, setChecked] = useState(item.checkbox?.defaultChecked ?? false);
  const okRef = useRef(null);
  const inputRef = useRef(null);
  const needValue = item.input?.required && !value.trim();

  const finish = (ok) => {
    if (ok && needValue) { inputRef.current?.focus(); return; }
    onDone(item, ok ? (item.kind === 'ask' ? { value: value.trim(), checked } : true) : (item.kind === 'ask' ? null : false));
  };

  useEffect(() => {
    const t = setTimeout(() => (item.input ? inputRef.current : okRef.current)?.focus(), 60);
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, checked]);

  return (
    <motion.div className="fixed inset-0 z-[100] flex items-end justify-center bg-ink/45 p-0 backdrop-blur-[3px] sm:items-center sm:p-4"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={() => finish(false)}>
      <motion.form role="alertdialog" aria-modal="true" aria-labelledby={`dlg-${item.id}`}
        className="relative w-full rounded-t-3xl bg-white p-6 shadow-lift sm:max-w-md sm:rounded-3xl"
        initial={{ y: 30, opacity: 0, scale: 0.98 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: 20, opacity: 0, scale: 0.98 }}
        transition={{ type: 'spring', damping: 28, stiffness: 340 }}
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); finish(true); }}>
        <button type="button" onClick={() => finish(false)} className="absolute right-4 top-4 rounded-full p-1.5 text-ink-mute hover:bg-slate-100" aria-label="Close"><X size={18} /></button>
        <div className="flex items-start gap-4">
          <div className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${tone.ring}`}><Icon size={22} /></div>
          <div className="min-w-0 flex-1 pr-6">
            <h3 id={`dlg-${item.id}`} className="text-lg font-bold leading-snug">{item.title || 'Are You Sure?'}</h3>
            {item.message && <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{item.message}</p>}
          </div>
        </div>

        {item.details?.length > 0 && (
          <dl className="mt-4 divide-y divide-slate-100 rounded-2xl border border-slate-100 bg-slate-50/60 text-sm">
            {item.details.map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-3 px-3.5 py-2"><dt className="text-ink-mute">{k}</dt><dd className="truncate text-right font-semibold">{v}</dd></div>
            ))}
          </dl>
        )}

        {item.input && (
          <div className="mt-4">
            {item.input.label && <label className="label" htmlFor={`dlg-in-${item.id}`}>{item.input.label}</label>}
            {item.input.multiline ? (
              <textarea id={`dlg-in-${item.id}`} ref={inputRef} rows={3} maxLength={item.input.maxLength || 240} className="input resize-none" placeholder={item.input.placeholder} value={value} onChange={(e) => setValue(e.target.value)} />
            ) : (
              <input id={`dlg-in-${item.id}`} ref={inputRef} type={item.input.type || 'text'} maxLength={item.input.maxLength || 240} autoComplete="off" className="input" placeholder={item.input.placeholder} value={value} onChange={(e) => setValue(e.target.value)} />
            )}
            {item.input.hint && <p className="mt-1.5 text-xs text-ink-mute">{item.input.hint}</p>}
          </div>
        )}

        {item.checkbox && (
          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl border border-slate-100 p-3 text-sm hover:bg-slate-50">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-600" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            <span><span className="font-semibold">{item.checkbox.label}</span>{item.checkbox.hint && <span className="mt-0.5 block text-xs text-ink-mute">{item.checkbox.hint}</span>}</span>
          </label>
        )}

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {item.cancelText !== false && <button type="button" className="btn-outline" onClick={() => finish(false)}>{item.cancelText || 'Cancel'}</button>}
          <button ref={okRef} type="submit" disabled={needValue}
            className={`btn shadow-soft focus-visible:outline-none focus-visible:ring-4 ${tone.btn}`}>{item.confirmText || 'Confirm'}</button>
        </div>
      </motion.form>
    </motion.div>
  );
}

export function DialogHost() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    push = (item) => setItems((list) => [...list, item]);
    if (queue.length) setItems((list) => [...list, ...queue.splice(0)]);
    return () => { push = null; };
  }, []);
  const onDone = (item, result) => {
    item.resolve(result);
    setItems((list) => list.filter((x) => x.id !== item.id));
  };
  const top = items[0];
  useEffect(() => {
    if (!top) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [top]);
  return <AnimatePresence>{top && <Dialog key={top.id} item={top} onDone={onDone} />}</AnimatePresence>;
}
