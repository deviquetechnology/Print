import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import toast from 'react-hot-toast';
import { Printer, Download, Eye, CheckCheck, Trash2, FileText, Image as ImageIcon, FileType2, Inbox, Phone, StickyNote, RefreshCw, QrCode, BellRing, MonitorCheck, Pencil, ArrowLeft, IndianRupee, BadgeCheck, Receipt, X } from 'lucide-react';
import { api, downloadBlob } from '../../lib/api';
import { connectSocket, askNotifyPermission } from '../../lib/socket';
import { bytes, fileKind, inr, timeAgo } from '../../lib/format';
import { buildPrintable, desktop, endPrintSession, fetchJobFile, printJobFile, waitForPrintEnd } from '../../lib/print';
import { PRINT_DEFAULTS, printSummary } from '../../lib/printFormat';
import { PAYMENT_LABELS } from '../../lib/pricing';
import PrintSettingsFields from '../../components/PrintSettingsFields';
import Countdown from '../../components/Countdown';
import StatusBadge from '../../components/StatusBadge';
import Empty from '../../components/Empty';
import Modal from '../../components/Modal';
import Spinner from '../../components/Spinner';

const TABS = [['active', 'Active'], ['done', 'Done'], ['expired', 'Expired'], ['all', 'All']];
const POLL_MS = 5000; // fallback when the live connection is down
const POLL_LIVE_MS = 30000; // safety refresh while live (Socket.IO) works

function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.18].forEach((t) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.15, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.15);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.16);
    });
  } catch { /* no audio */ }
}

function notifyNewJob(job) {
  const title = `New Print Job #${job.token}`;
  const body = `${job.files.length} File${job.files.length > 1 ? 's' : ''}${job.customerName ? ` · ${job.customerName}` : ''}`;
  if (desktop) desktop.notify({ title, body });
  else if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, icon: '/favicon.svg' });
}

const optText = (o) => [
  `${o.copies} ${o.copies > 1 ? 'Copies' : 'Copy'}`,
  o.color === 'color' ? 'Colour' : 'B&W',
  o.sides === 'double' ? 'Both Sides' : 'Single Side',
  o.paperSize,
  o.pageRange ? `Pages ${o.pageRange}` : 'All Pages',
];

function KindIcon({ f }) {
  const k = fileKind(f.mimeType, f.originalName);
  const I = k === 'pdf' || k === 'file' ? FileText : k === 'image' ? ImageIcon : FileType2;
  return <I size={18} className={k === 'pdf' ? 'text-red-500' : k === 'image' ? 'text-emerald-600' : 'text-brand-600'} />;
}

/**
 * Full screen preview with the print settings applied. Always has "Back To Jobs";
 * Escape and the browser Back button also close it (it never leaves the dashboard).
 */
function Preview({ job, file, onClose, onPrint, onEdit }) {
  const [view, setView] = useState(null);
  const [err, setErr] = useState('');
  const backRef = useRef(null);
  useEffect(() => {
    if (!file) return undefined;
    let alive = true; let url; let revoke;
    fetchJobFile(job._id, file._id)
      .then((b) => buildPrintable(job, file, b))
      .then((p) => {
        if (!alive) return;
        revoke = p.revoke;
        if (p.type === 'pdf') { url = URL.createObjectURL(p.blob); setView({ type: 'pdf', url, changed: p.changed }); } else setView(p);
      })
      .catch((e) => alive && setErr(e.message));
    return () => { alive = false; if (url) URL.revokeObjectURL(url); if (revoke) URL.revokeObjectURL(revoke); setView(null); setErr(''); };
  }, [job, file]);

  // Browser Back closes the preview instead of leaving the dashboard; Escape closes too
  useEffect(() => {
    if (!file) return undefined;
    window.history.pushState({ dpPreview: true }, '');
    const onPop = () => onClose(true);
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    setTimeout(() => backRef.current?.focus(), 50);
    return () => { window.removeEventListener('popstate', onPop); window.removeEventListener('keydown', onKey); };
  }, [file, onClose]);

  if (!file) return null;
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-100" role="dialog" aria-modal="true" aria-label={`Preview ${file.originalName}`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-3 shadow-soft">
        <button ref={backRef} type="button" className="btn-primary" onClick={() => onClose()}><ArrowLeft size={16} /> Back To Jobs</button>
        <div className="min-w-0 flex-1 px-2">
          <p className="truncate text-sm font-bold">Token #{job.token} · {file.originalName}</p>
          <p className="truncate text-xs text-ink-mute">{optText(file.options).join(' · ')} · {printSummary(file.print || PRINT_DEFAULTS)}</p>
        </div>
        <button type="button" className="btn-outline" onClick={() => onEdit(job, file)}><Pencil size={15} /> Edit</button>
        <button type="button" className="btn-outline" onClick={() => downloadBlob(`/shop/jobs/${job._id}/files/${file._id}?download=1`, 'shop', file.originalName).catch((e) => toast.error(e.message))}><Download size={15} /> Download</button>
        <button type="button" className="btn-primary" onClick={() => onPrint(job, file)}><Printer size={15} /> Print</button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {err && <p className="text-sm text-red-600">{err}</p>}
        {!view && !err && <Spinner full />}
        {view?.type === 'html' && <iframe title="preview" srcDoc={view.html} className="mx-auto block h-full min-h-[70vh] w-full max-w-4xl rounded-xl border border-slate-200 bg-white shadow-soft" />}
        {view?.type === 'pdf' && <iframe title="preview" src={view.url} className="h-full min-h-[70vh] w-full rounded-xl border border-slate-200 bg-white" />}
        {view?.type === 'doc' && (
          <div className="card mx-auto max-w-lg p-6 text-center text-sm text-ink-soft">
            Word Files Cannot Be Previewed In The Browser. Please Download And Open In MS Word, Or Use The Desktop App (Prints With The Document's Own Formatting).
          </div>
        )}
      </div>
    </div>
  );
}

/** Shown while the browser print dialog is open, so there is always a way back */
function PrintOverlay() {
  const [s, setS] = useState(null);
  useEffect(() => {
    const h = (e) => {
      const d = e.detail || {};
      if (d.state === 'start') setS(d);
      if (d.state === 'end') {
        setS(null);
        // return focus to the dashboard / the job that was printed
        window.focus();
        const el = d.jobId && document.getElementById(`job-${d.jobId}`);
        if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.focus({ preventScroll: true }); }
      }
    };
    const k = (e) => { if (e.key === 'Escape') endPrintSession('back'); };
    window.addEventListener('dp:print', h);
    window.addEventListener('keydown', k);
    return () => { window.removeEventListener('dp:print', h); window.removeEventListener('keydown', k); endPrintSession('unmount'); };
  }, []);
  if (!s) return null;
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-ink/40 p-4 backdrop-blur-sm">
      <div className="card w-full max-w-sm p-6 text-center">
        <Printer className="mx-auto text-brand-600" size={36} />
        <h3 className="mt-3 text-lg font-bold">Printing{s.step ? ` File ${s.step.index} Of ${s.step.total}` : ''}</h3>
        <p className="mt-1 truncate text-sm text-ink-soft">{s.title}</p>
        <p className="mt-2 text-xs text-ink-mute">Finish Or Cancel The Print Window, Then Come Back Here.</p>
        <div className="mt-5 grid gap-2">
          {s.step && s.step.index < s.step.total && <button type="button" className="btn-primary" onClick={() => endPrintSession('next')}>Next File</button>}
          <button type="button" className={s.step && s.step.index < s.step.total ? 'btn-outline' : 'btn-primary'} onClick={() => endPrintSession('back')}><ArrowLeft size={16} /> Back To Jobs</button>
        </div>
      </div>
    </div>
  );
}

function EditFileModal({ job, file, defaults, onClose, onSaved }) {
  const [o, setO] = useState(null);
  const [ps, setPs] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!file) return;
    setO({ ...file.options });
    const ov = {};
    Object.keys(PRINT_DEFAULTS).forEach((k) => { if (file.printSettings?.[k] !== null && file.printSettings?.[k] !== undefined) ov[k] = file.printSettings[k]; });
    setPs(ov);
  }, [file]);
  if (!file || !o) return null;
  const set = (patch) => setO({ ...o, ...patch });
  const save = async () => {
    setBusy(true);
    try {
      const printSettings = {};
      Object.keys(PRINT_DEFAULTS).forEach((k) => { printSettings[k] = ps[k] ?? null; });
      const r = await api(`/shop/jobs/${job._id}/files/${file._id}`, { method: 'PATCH', auth: 'shop', body: { options: o, printSettings } });
      toast.success(r.priceChanged && r.job.amount !== null ? `Saved · New Price ${inr(r.job.amount)}` : 'Print Options Saved');
      onSaved(r.job);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={!!file} onClose={onClose} title={`Edit · ${file.originalName}`} wide>
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label">Copies</label>
            <input type="number" min={1} max={500} className="input" value={o.copies} onChange={(e) => set({ copies: Math.min(500, Math.max(1, Number(e.target.value) || 1)) })} />
          </div>
          <div>
            <label className="label">Paper Size</label>
            <select className="input" value={o.paperSize} onChange={(e) => set({ paperSize: e.target.value })}>
              {['A4', 'A3', 'A5', 'Letter', 'Legal'].map((x) => <option key={x}>{x}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Colour</label>
            <div className="seg">{[['bw', 'Black & White'], ['color', 'Colour']].map(([v, l]) => <button type="button" key={v} data-active={o.color === v} onClick={() => set({ color: v })}>{l}</button>)}</div>
          </div>
          <div>
            <label className="label">Sides</label>
            <div className="seg">{[['single', 'Single Side'], ['double', 'Both Sides']].map(([v, l]) => <button type="button" key={v} data-active={o.sides === v} onClick={() => set({ sides: v })}>{l}</button>)}</div>
          </div>
          <div className="sm:col-span-2">
            <label className="label">Page Range {file.totalPages ? `(Document Has ${file.totalPages}${file.pagesEstimated ? '~' : ''} Pages)` : ''}</label>
            <input className="input" placeholder="All Pages, Or 1-3,5" value={o.pageRange} onChange={(e) => set({ pageRange: e.target.value.replace(/[^\d,\-\s]/g, '') })} />
          </div>
        </div>
        <div>
          <h4 className="mb-2 text-sm font-bold">Print Formatting <span className="font-normal text-ink-mute">· Leave On Shop Default Unless Needed</span></h4>
          <PrintSettingsFields value={ps} onChange={setPs} allowDefault defaults={defaults} />
          <p className="mt-2 text-xs text-ink-mute">Font Size And Line Height Apply To Text Files. Margins, Scale And Orientation Apply To Photos, Text And PDFs. Word Files Print With Their Own Formatting.</p>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-outline" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save Changes'}</button>
        </div>
      </div>
    </Modal>
  );
}

function ScreenshotModal({ job, onClose }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!job) return undefined;
    let u;
    api(`/shop/jobs/${job._id}/payment-screenshot`, { auth: 'shop', raw: true }).then((r) => r.blob()).then((b) => { u = URL.createObjectURL(b); setUrl(u); }).catch((e) => toast.error(e.message));
    return () => { if (u) URL.revokeObjectURL(u); setUrl(null); };
  }, [job]);
  return (
    <Modal open={!!job} onClose={onClose} title={job ? `Payment Screenshot · Token #${job.token}` : ''}>
      {job && <p className="mb-3 text-sm">UTR: <span className="font-mono font-semibold">{job.payment.utr}</span> · Amount {inr(job.amount)}</p>}
      {url ? <img src={url} alt="Payment Screenshot" className="mx-auto max-h-[65vh] rounded-xl" /> : <Spinner full />}
      <p className="mt-3 text-xs text-ink-mute">Check The UTR In Your Bank / UPI App Before Clicking Verify.</p>
    </Modal>
  );
}

function JobCard({ job, onChanged, onPreview, onEdit, onShot, printedFiles = [], onFilePrinted, onPrintProgressClear }) {
  const [busy, setBusy] = useState('');
  const act = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (e) { toast.error(e.message); } finally { setBusy(''); }
  };
  const doPrint = (file) => act(`print-${file._id}`, async () => {
    const r = await printJobFile(job, file);
    if (r.needsDownload) {
      toast('Word File: Downloading. Print It From MS Word.', { icon: '📄' });
      await downloadBlob(`/shop/jobs/${job._id}/files/${file._id}?download=1`, 'shop', file.originalName);
    } else if (r.silent) {
      onFilePrinted(job, file);
      toast.success(`Sent To ${r.printer}`);
    } else if (r.dialog) {
      const reason = await waitForPrintEnd(job._id);
      if (reason === 'afterprint') onFilePrinted(job, file);
    }
  });
  const printAll = () => act('printall', async () => {
    for (const [i, f] of job.files.entries()) {
      // eslint-disable-next-line no-await-in-loop
      const r = await printJobFile(job, f, { step: job.files.length > 1 ? { index: i + 1, total: job.files.length } : undefined });
      // eslint-disable-next-line no-await-in-loop
      if (r.needsDownload) await downloadBlob(`/shop/jobs/${job._id}/files/${f._id}?download=1`, 'shop', f.originalName);
      if (r.dialog) {
        // wait until the print window is closed (afterprint) or the shopkeeper clicks Next / Back To Jobs
        // eslint-disable-next-line no-await-in-loop
        const reason = await waitForPrintEnd(job._id);
        if (reason !== 'afterprint' && reason !== 'next') break;
        onFilePrinted(job, f);
      }
      if (r.silent) onFilePrinted(job, f);
    }
  });
  const setStatus = (status) => act(status, async () => {
    await api(`/shop/jobs/${job._id}/status`, { method: 'PATCH', auth: 'shop', body: { status } });
    onChanged();
  });
  const printedFileIds = new Set(printedFiles);
  const allFilesPrinted = job.files.length > 0 && job.files.every((file) => printedFileIds.has(file._id));
  const printComplete = job.status === 'printed' || allFilesPrinted;
  const finishJob = () => act('done', async () => {
    if (job.status === 'pending') {
      await api(`/shop/jobs/${job._id}/status`, { method: 'PATCH', auth: 'shop', body: { status: 'printed' } });
    }
    await api(`/shop/jobs/${job._id}/status`, { method: 'PATCH', auth: 'shop', body: { status: 'done' } });
    onPrintProgressClear(job._id);
    toast.success(`Token #${job.token}: Print Completed Successfully`);
    onChanged();
  });
  const del = () => {
    if (!window.confirm(`Delete Job #${job.token} And Its Files?`)) return;
    act('delete', async () => {
      await api(`/shop/jobs/${job._id}`, { method: 'DELETE', auth: 'shop' });
      toast.success('Job Deleted');
      onChanged();
    });
  };
  const live = job.downloadable;
  const pay = job.payment || { status: 'none' };
  const setPayment = (status) => act(`pay-${status}`, async () => {
    await api(`/shop/jobs/${job._id}/payment`, { method: 'PATCH', auth: 'shop', body: { status } });
    if (status === 'verified') toast.success(`Payment ${inr(job.amount)} Verified`);
    onChanged();
  });
  const [amtEdit, setAmtEdit] = useState(null); // null = closed, string = typing
  const saveAmount = (value) => act('amount', async () => {
    const amount = value === null ? null : Number(value);
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) throw new Error('Enter A Valid Amount');
    const r = await api(`/shop/jobs/${job._id}/amount`, { method: 'PATCH', auth: 'shop', body: { amount } });
    setAmtEdit(null);
    toast.success(amount === null ? 'Back To Rate Card Price' : `Amount Set To ${inr(r.job.amount)} · Customer Sees It Live`);
    onChanged();
  });

  return (
    <motion.div layout initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }}
      id={`job-${job._id}`} tabIndex={-1}
      className={`card overflow-hidden outline-none focus:ring-4 focus:ring-brand-200 ${job.status === 'pending' && live ? 'ring-2 ring-amber-200' : ''}`}>
      <div className="flex flex-wrap items-start gap-4 p-5">
        <div className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-brand-600 text-white shadow-soft">
          <div className="text-center leading-none"><p className="text-[10px] font-semibold uppercase text-brand-100">Token</p><p className="font-display text-2xl font-extrabold">#{job.token}</p></div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-bold">{job.customerName || 'Walk-In Customer'}</h3>
            <StatusBadge status={job.status} />
            {live ? <Countdown to={job.expiresAt} /> : null}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
            <span>{timeAgo(job.createdAt)}</span>
            {job.customerPhone && <a href={`tel:${job.customerPhone}`} className="flex items-center gap-1 hover:text-brand-700"><Phone size={12} /> {job.customerPhone}</a>}
            <span>{job.files.length} File{job.files.length > 1 ? 's' : ''} · Keep {job.retentionHours === 24 ? '1 Day' : `${job.retentionHours} Hr`}</span>
          </div>
          {amtEdit !== null ? (
            <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); saveAmount(amtEdit); }}>
              <div className="relative w-32">
                <span className="pointer-events-none absolute left-2.5 top-2 text-sm text-ink-mute">₹</span>
                <input autoFocus type="number" min={0} max={100000} step="0.5" inputMode="decimal" className="input py-1.5 pl-6 pr-2" value={amtEdit} onChange={(e) => setAmtEdit(e.target.value)} placeholder="0" />
              </div>
              <button className="btn-sm btn-primary" disabled={!!busy || amtEdit === ''}>Apply</button>
              {job.amountManual && <button type="button" className="btn-sm btn-outline" onClick={() => saveAmount(null)} disabled={!!busy}>Use Rate Card</button>}
              <button type="button" className="btn-sm btn-outline" onClick={() => setAmtEdit(null)}>Cancel</button>
            </form>
          ) : (job.amount === null || job.amount === undefined) && pay.status !== 'verified' && (
            <button type="button" className="btn-sm btn-soft mt-2" onClick={() => setAmtEdit('')}><IndianRupee size={13} /> Set Amount</button>
          )}
          {amtEdit === null && (job.amount !== null && job.amount !== undefined) && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="chip bg-slate-900 text-white"><IndianRupee size={12} />{inr(job.amount).replace('₹', '')}{job.pricePartial ? ' + Word At Shop' : ''}{job.amountManual ? ' · Manual' : ''}</span>
              {pay.status !== 'verified' && <button type="button" className="chip bg-white text-ink-soft ring-1 ring-slate-200 hover:bg-slate-50" onClick={() => setAmtEdit(String(job.amount ?? ''))}><Pencil size={11} /> Change Amount</button>}
              <StatusBadge status={pay.status} label={PAYMENT_LABELS[pay.status]} />
              {pay.utr && <span className="chip bg-white font-mono text-ink-soft ring-1 ring-slate-200">UTR {pay.utr}</span>}
              {pay.hasScreenshot && <button type="button" className="chip bg-white text-brand-700 ring-1 ring-brand-200 hover:bg-brand-50" onClick={() => onShot(job)}><Receipt size={12} /> Screenshot</button>}
              {pay.status !== 'verified' && job.amount > 0 && (
                <button type="button" className="btn-sm btn-soft" onClick={() => setPayment('verified')} disabled={!!busy}>
                  <BadgeCheck size={13} /> {pay.status === 'claimed' ? 'Verify Payment' : 'Mark Paid'}
                </button>
              )}
              {pay.status === 'verified' && <button type="button" className="btn-sm btn-outline" onClick={() => setPayment('unpaid')} disabled={!!busy}><X size={12} /> Undo</button>}
            </div>
          )}
          {job.note && <p className="mt-2 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800"><StickyNote size={14} className="mt-0.5 shrink-0" /> {job.note}</p>}
        </div>
        {live && (
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <button type="button" className="btn-primary flex-1 sm:flex-none" onClick={printAll} disabled={!!busy}><Printer size={16} /> {busy === 'printall' ? 'Printing…' : 'Print All'}</button>
            {job.status !== 'done' && <button type="button" className="btn-soft flex-1 sm:flex-none" onClick={printComplete ? finishJob : () => setStatus('printed')} disabled={!!busy}><CheckCheck size={16} /> {printComplete ? 'Print Complete · Mark Done' : 'Mark Printed'}</button>}
            {!printComplete && printedFiles.length > 0 && <p className="w-full self-center text-xs text-ink-mute">Printed {printedFiles.length} of {job.files.length} files</p>}
          </div>
        )}
      </div>
      <div className="divide-y divide-slate-100 border-t border-slate-100 bg-slate-50/50">
        {job.files.map((f) => (
          <div key={f._id} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <KindIcon f={f} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{f.originalName} <span className="font-normal text-ink-mute">· {bytes(f.size)}{f.pages ? ` · ${f.pages}${f.pagesEstimated ? '~' : ''} Page${f.pages > 1 ? 's' : ''}` : ''}{f.price !== null && f.price !== undefined ? ` · ${inr(f.price)}` : ''}</span></p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {optText(f.options).map((t, i) => (
                  <span key={t} className={`chip ${i === 1 && f.options.color === 'color' ? 'bg-fuchsia-50 text-fuchsia-700' : 'bg-white text-ink-soft ring-1 ring-slate-200'}`}>{t}</span>
                ))}
                {Object.values(f.printSettings || {}).some((x) => x !== null && x !== undefined) && <span className="chip bg-brand-50 text-brand-700">Custom Format</span>}
              </div>
            </div>
            {live ? (
              <div className="flex gap-1">
                <button type="button" title="Edit Print Options" className="btn-outline btn-sm" onClick={() => onEdit(job, f)}><Pencil size={14} /> Edit</button>
                <button type="button" title="Preview" className="btn-outline btn-sm" onClick={() => onPreview(job, f)}><Eye size={14} /></button>
                <button type="button" title="Print" className="btn-outline btn-sm" onClick={() => doPrint(f)} disabled={!!busy}><Printer size={14} /></button>
                <button type="button" title="Download" className="btn-outline btn-sm" onClick={() => act(`dl-${f._id}`, () => downloadBlob(`/shop/jobs/${job._id}/files/${f._id}?download=1`, 'shop', f.originalName))}><Download size={14} /></button>
              </div>
            ) : <span className="text-xs text-ink-mute">File Deleted</span>}
          </div>
        ))}
      </div>
      <div className="flex justify-end gap-2 px-5 py-2.5">
        {job.status === 'printed' && live && <button type="button" className="btn-sm btn-outline" onClick={() => setStatus('pending')}>Move Back To Pending</button>}
        <button type="button" className="btn-sm btn-danger" onClick={del} disabled={!!busy}><Trash2 size={13} /> Delete</button>
      </div>
    </motion.div>
  );
}

export default function Dashboard() {
  const { shop, refresh } = useOutletContext();
  const [tab, setTab] = useState('active');
  const [jobs, setJobs] = useState(null);
  const [stats, setStats] = useState({ today: 0, pending: 0, earningsToday: 0, dueToday: 0, pricingOn: false });
  const [qr, setQr] = useState(null);
  const [preview, setPreview] = useState({ job: null, file: null });
  const [edit, setEdit] = useState({ job: null, file: null });
  const [shot, setShot] = useState(null);
  const [defaults, setDefaults] = useState(PRINT_DEFAULTS);
  const [printer, setPrinter] = useState(null);
  const [printProgress, setPrintProgress] = useState({});
  const seen = useRef(null);

  const load = useCallback(async () => {
    try {
      const [d, s] = await Promise.all([api(`/shop/jobs?view=${tab}`, { auth: 'shop' }), api('/shop/stats', { auth: 'shop' })]);
      setJobs(d.jobs);
      setStats(s);
      // new-job detection works on the "active" queue regardless of tab
      const active = tab === 'active' ? d.jobs : (await api('/shop/jobs?view=active', { auth: 'shop' })).jobs;
      if (seen.current) {
        const fresh = active.filter((j) => !seen.current.has(j._id));
        if (fresh.length) {
          beep();
          fresh.forEach(notifyNewJob);
          toast.success(`New Job #${fresh[0].token} Received`, { icon: '🖨️' });
        }
      }
      seen.current = new Set([...(seen.current || []), ...active.map((j) => j._id)]);
    } catch (e) {
      if (e.code === 'SUBSCRIPTION_EXPIRED' || e.code === 'SHOP_SUSPENDED') refresh();
      else if (e.code !== 'NETWORK') toast.error(e.message, { id: 'jobs-err' });
    }
  }, [tab, refresh]);

  const liveRef = useRef(false);
  const loadRef = useRef(load);
  loadRef.current = load;
  const [live, setLive] = useState(false);

  useEffect(() => {
    setJobs(null);
    load();
    let last = Date.now();
    const t = setInterval(() => {
      const every = liveRef.current ? POLL_LIVE_MS : POLL_MS;
      if (Date.now() - last >= every && (!document.hidden || desktop)) { last = Date.now(); load(); }
    }, 1000);
    return () => clearInterval(t);
  }, [load]);

  // Real-time: new upload rings at once, customer payment shows at once
  useEffect(() => {
    askNotifyPermission();
    const sock = connectSocket({ who: 'shop' });
    sock.on('connect', () => { liveRef.current = true; setLive(true); });
    sock.on('disconnect', () => { liveRef.current = false; setLive(false); });
    sock.on('job:new', () => loadRef.current()); // load() beeps + notifies for every new token
    sock.on('job:updated', (e) => {
      if (e.what === 'payment' && e.payment === 'claimed') toast.success(`Token #${e.token}: Customer Says Paid${e.amount ? ` ${inr(e.amount)}` : ''}. Please Verify.`, { icon: '💸', duration: 6000 });
      if (e.what === 'payment' && e.payment === 'at_shop') toast(`Token #${e.token}: Will Pay At Counter`, { icon: '🧾' });
      loadRef.current();
    });
    return () => sock.disconnect();
  }, []);

  useEffect(() => {
    api('/shop/qr', { auth: 'shop' }).then(setQr).catch(() => {});
    api('/shop/settings', { auth: 'shop' }).then((d) => setDefaults(d.printDefaults)).catch(() => {});
    if (desktop) desktop.getSettings().then((s) => setPrinter(s?.printerName || null)).catch(() => {});
  }, []);

  // fromPop = closed by the browser Back button (history entry already gone)
  const closePreview = useCallback((fromPop) => {
    setPreview({ job: null, file: null });
    if (fromPop !== true && window.history.state?.dpPreview) window.history.back();
  }, []);
  const recordPrintedFile = (job, file) => {
    setPrintProgress((previous) => {
      const printed = new Set(previous[job._id] || []);
      printed.add(file._id);
      return { ...previous, [job._id]: Array.from(printed) };
    });
  };
  const clearPrintProgress = (jobId) => {
    setPrintProgress((previous) => {
      const next = { ...previous };
      delete next[jobId];
      return next;
    });
  };
  const printFromPreview = async (job, file) => {
    closePreview();
    try {
      const r = await printJobFile(job, file);
      if (r.needsDownload) {
        toast('Word File: Downloading. Print It From MS Word.', { icon: '📄' });
        await downloadBlob(`/shop/jobs/${job._id}/files/${file._id}?download=1`, 'shop', file.originalName);
      } else if (r.silent) {
        recordPrintedFile(job, file);
        toast.success(`Sent To ${r.printer}`);
      } else if (r.dialog) {
        const reason = await waitForPrintEnd(job._id);
        if (reason === 'afterprint') recordPrintedFile(job, file);
      }
    } catch (e) {
      toast.error(e.message);
    }
  };
  const onSavedEdit = (job) => {
    setEdit({ job: null, file: null });
    setJobs((list) => list?.map((j) => (j._id === job._id ? job : j)));
    // keep the preview in sync if it is open for this job
    setPreview((p) => (p.job?._id === job._id ? { job, file: job.files.find((f) => f._id === p.file._id) } : p));
    load();
  };

  const canNotify = !desktop && 'Notification' in window && Notification.permission === 'default';

  return (
    <div className="mx-auto max-w-5xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold">
            Print Jobs
            <span className={`chip text-[11px] ${live ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-ink-mute'}`}>
              <span className={`h-2 w-2 rounded-full ${live ? 'animate-pulse bg-emerald-500' : 'bg-slate-400'}`} /> {live ? 'Live' : 'Connecting…'}
            </span>
          </h1>
          <p className="text-sm text-ink-soft">{live ? 'New Jobs Appear Instantly' : 'Auto Refresh Every 5 Seconds'} · {shop?.name}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canNotify && <button type="button" className="btn-outline" onClick={() => Notification.requestPermission()}><BellRing size={16} /> Enable Alerts</button>}
          {desktop && (
            <button type="button" className="btn-outline" onClick={() => desktop.openSettings()}>
              <MonitorCheck size={16} className={printer ? 'text-emerald-600' : 'text-amber-500'} /> {printer || 'Choose Printer'}
            </button>
          )}
          <button type="button" className="btn-outline" onClick={load}><RefreshCw size={16} /> Refresh</button>
        </div>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card p-5"><p className="text-xs font-semibold uppercase text-ink-mute">Jobs Today</p><p className="mt-1 font-display text-3xl font-extrabold">{stats.today}</p></div>
        <div className="card p-5"><p className="text-xs font-semibold uppercase text-ink-mute">Pending</p><p className="mt-1 font-display text-3xl font-extrabold text-amber-600">{stats.pending}</p></div>
        <div className="card p-5">
          <p className="text-xs font-semibold uppercase text-ink-mute">Today's Earnings</p>
          <p className="mt-1 font-display text-3xl font-extrabold text-emerald-600">{inr(stats.earningsToday)}</p>
          <p className="text-xs text-ink-mute">{stats.pricingOn ? `${inr(stats.dueToday)} Not Verified Yet` : <Link to="/dashboard/settings" className="font-semibold text-brand-700">Set Your Rates →</Link>}</p>
        </div>
        <Link to="/dashboard/qr" className="card flex items-center gap-4 p-4 transition hover:shadow-lift">
          {qr ? <img src={qr.dataUrl} alt="Shop QR" className="h-16 w-16 rounded-lg" /> : <QrCode size={48} className="text-brand-200" />}
          <div className="min-w-0"><p className="text-sm font-bold">Your Shop QR</p><p className="truncate text-xs text-ink-mute">{qr?.url}</p><p className="mt-1 text-xs font-semibold text-brand-700">Print Poster →</p></div>
        </Link>
      </div>

      <div className="mt-6 flex gap-1 overflow-x-auto rounded-2xl bg-white p-1 shadow-soft sm:w-fit">
        {TABS.map(([k, l]) => (
          <button type="button" key={k} onClick={() => setTab(k)} className={`whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold transition ${tab === k ? 'bg-brand-600 text-white' : 'text-ink-soft hover:bg-slate-50'}`}>{l}</button>
        ))}
      </div>

      <div className="mt-5 space-y-4">
        {jobs === null && <Spinner full />}
        {jobs && jobs.length === 0 && (
          <Empty icon={Inbox} title="No Jobs Here" text={tab === 'active' ? 'New Uploads Appear Here Automatically. Put Your Shop QR Poster On The Counter.' : 'Nothing To Show.'}>
            {tab === 'active' && <Link to="/dashboard/qr" className="btn-soft">Get Shop QR Poster</Link>}
          </Empty>
        )}
        <AnimatePresence>
          {jobs?.map((j) => (
            <JobCard key={j._id} job={j} onChanged={load} printedFiles={printProgress[j._id]} onFilePrinted={recordPrintedFile} onPrintProgressClear={clearPrintProgress}
              onPreview={(job, file) => setPreview({ job, file })}
              onEdit={(job, file) => setEdit({ job, file })} onShot={setShot} />
          ))}
        </AnimatePresence>
      </div>
      <Preview job={preview.job} file={preview.file} onClose={closePreview} onPrint={printFromPreview} onEdit={(job, file) => setEdit({ job, file })} />
      <EditFileModal job={edit.job} file={edit.file} defaults={defaults} onClose={() => setEdit({ job: null, file: null })} onSaved={onSavedEdit} />
      <ScreenshotModal job={shot} onClose={() => setShot(null)} />
      <PrintOverlay />
    </div>
  );
}
