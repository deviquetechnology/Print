import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import toast from 'react-hot-toast';
import { Printer, Download, Eye, CheckCheck, Trash2, FileText, Image as ImageIcon, FileType2, Inbox, Phone, StickyNote, RefreshCw, QrCode, BellRing, MonitorCheck } from 'lucide-react';
import { api, downloadBlob } from '../../lib/api';
import { bytes, fileKind, timeAgo } from '../../lib/format';
import { desktop, fetchJobFile, printJobFile } from '../../lib/print';
import Countdown from '../../components/Countdown';
import StatusBadge from '../../components/StatusBadge';
import Empty from '../../components/Empty';
import Modal from '../../components/Modal';
import Spinner from '../../components/Spinner';

const TABS = [['active', 'Active'], ['done', 'Done'], ['expired', 'Expired'], ['all', 'All']];
const POLL_MS = 5000;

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
  const I = k === 'pdf' ? FileText : k === 'image' ? ImageIcon : FileType2;
  return <I size={18} className={k === 'pdf' ? 'text-red-500' : k === 'image' ? 'text-emerald-600' : 'text-brand-600'} />;
}

function Preview({ job, file, onClose }) {
  const [url, setUrl] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!file) return undefined;
    let u;
    fetchJobFile(job._id, file._id).then((b) => { u = URL.createObjectURL(b); setUrl(u); }).catch((e) => setErr(e.message));
    return () => { if (u) URL.revokeObjectURL(u); setUrl(null); setErr(''); };
  }, [job, file]);
  const k = file && fileKind(file.mimeType, file.originalName);
  return (
    <Modal open={!!file} onClose={onClose} title={file?.originalName || ''} wide>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {!url && !err && <Spinner full />}
      {url && k === 'image' && <img src={url} alt="" className="mx-auto max-h-[70vh] rounded-xl" />}
      {url && k === 'pdf' && <iframe title="preview" src={url} className="h-[70vh] w-full rounded-xl border border-slate-100" />}
      {url && k === 'doc' && <p className="text-sm text-ink-soft">Word Files Cannot Be Previewed In The Browser. Please Download And Open In MS Word, Or Use The Desktop App.</p>}
    </Modal>
  );
}

function JobCard({ job, onChanged, onPreview }) {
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
    } else if (r.silent) toast.success(`Sent To ${r.printer}`);
  });
  const printAll = () => act('printall', async () => {
    for (const f of job.files) {
      // eslint-disable-next-line no-await-in-loop
      const r = await printJobFile(job, f);
      if (r.needsDownload) await downloadBlob(`/shop/jobs/${job._id}/files/${f._id}?download=1`, 'shop', f.originalName);
    }
    if (job.status === 'pending') {
      await api(`/shop/jobs/${job._id}/status`, { method: 'PATCH', auth: 'shop', body: { status: 'printed' } });
      onChanged();
    }
  });
  const setStatus = (status) => act(status, async () => {
    await api(`/shop/jobs/${job._id}/status`, { method: 'PATCH', auth: 'shop', body: { status } });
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

  return (
    <motion.div layout initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }}
      className={`card overflow-hidden ${job.status === 'pending' && live ? 'ring-2 ring-amber-200' : ''}`}>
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
          {job.note && <p className="mt-2 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800"><StickyNote size={14} className="mt-0.5 shrink-0" /> {job.note}</p>}
        </div>
        {live && (
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <button type="button" className="btn-primary flex-1 sm:flex-none" onClick={printAll} disabled={!!busy}><Printer size={16} /> {busy === 'printall' ? 'Printing…' : 'Print All'}</button>
            {job.status !== 'done' && <button type="button" className="btn-soft flex-1 sm:flex-none" onClick={() => setStatus(job.status === 'pending' ? 'printed' : 'done')} disabled={!!busy}><CheckCheck size={16} /> {job.status === 'pending' ? 'Mark Printed' : 'Mark Done'}</button>}
          </div>
        )}
      </div>
      <div className="divide-y divide-slate-100 border-t border-slate-100 bg-slate-50/50">
        {job.files.map((f) => (
          <div key={f._id} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <KindIcon f={f} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{f.originalName} <span className="font-normal text-ink-mute">· {bytes(f.size)}</span></p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {optText(f.options).map((t, i) => (
                  <span key={t} className={`chip ${i === 1 && f.options.color === 'color' ? 'bg-fuchsia-50 text-fuchsia-700' : 'bg-white text-ink-soft ring-1 ring-slate-200'}`}>{t}</span>
                ))}
              </div>
            </div>
            {live ? (
              <div className="flex gap-1">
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
  const [stats, setStats] = useState({ today: 0, pending: 0 });
  const [qr, setQr] = useState(null);
  const [preview, setPreview] = useState({ job: null, file: null });
  const [printer, setPrinter] = useState(null);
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

  useEffect(() => {
    setJobs(null);
    load();
    const t = setInterval(() => { if (!document.hidden || desktop) load(); }, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    api('/shop/qr', { auth: 'shop' }).then(setQr).catch(() => {});
    if (desktop) desktop.getSettings().then((s) => setPrinter(s?.printerName || null)).catch(() => {});
  }, []);

  const canNotify = !desktop && 'Notification' in window && Notification.permission === 'default';

  return (
    <div className="mx-auto max-w-5xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold">Print Jobs</h1>
          <p className="text-sm text-ink-soft">Auto Refresh Every 5 Seconds · {shop?.name}</p>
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

      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        <div className="card p-5"><p className="text-xs font-semibold uppercase text-ink-mute">Jobs Today</p><p className="mt-1 font-display text-3xl font-extrabold">{stats.today}</p></div>
        <div className="card p-5"><p className="text-xs font-semibold uppercase text-ink-mute">Pending</p><p className="mt-1 font-display text-3xl font-extrabold text-amber-600">{stats.pending}</p></div>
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
          {jobs?.map((j) => <JobCard key={j._id} job={j} onChanged={load} onPreview={(job, file) => setPreview({ job, file })} />)}
        </AnimatePresence>
      </div>
      <Preview job={preview.job} file={preview.file} onClose={() => setPreview({ job: null, file: null })} />
    </div>
  );
}
