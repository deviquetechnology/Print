import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { ArrowLeft, FileUp, Printer, Trash2, UploadCloud } from 'lucide-react';
import { api } from '../../lib/api';

const DEFAULT_OPTIONS = { copies: 1, color: 'bw', sides: 'single', pageRange: '', paperSize: 'A4' };
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt';
const MAX_FILES = 10;
const MAX_MB = 10;

export default function ManualUpload() {
  const navigate = useNavigate();
  const inputRef = useRef(null);
  const [files, setFiles] = useState([]);
  const [options, setOptions] = useState(DEFAULT_OPTIONS);
  const [customerName, setCustomerName] = useState('Walk-In Customer');
  const [customerPhone, setCustomerPhone] = useState('');
  const [note, setNote] = useState('');
  const [retentionHours, setRetentionHours] = useState(24);
  const [busy, setBusy] = useState(false);
  const settings = useQuery({
    queryKey: ['shop-settings'],
    queryFn: () => api('/shop/settings', { auth: 'shop' }),
    staleTime: 60_000,
  });

  const totalBytes = useMemo(() => files.reduce((n, f) => n + f.size, 0), [files]);
  const addFiles = (list) => {
    const next = [...files];
    for (const file of Array.from(list || [])) {
      if (next.length >= MAX_FILES) { toast.error(`Maximum ${MAX_FILES} files per walk-in job.`); break; }
      if (file.size > MAX_MB * 1024 * 1024) { toast.error(`${file.name} is larger than ${MAX_MB} MB.`); continue; }
      if (!new RegExp(`\\.(${ACCEPT.split(',').map((x) => x.replace('.', '')).join('|')})$`, 'i').test(file.name)) {
        toast.error(`${file.name}: choose PDF, image, Word, or TXT.`); continue;
      }
      if (!next.some((x) => x.name === file.name && x.size === file.size && x.lastModified === file.lastModified)) next.push(file);
    }
    setFiles(next);
  };

  const submit = async (event) => {
    event.preventDefault();
    if (busy || !files.length) return;
    setBusy(true);
    const form = new FormData();
    files.forEach((file) => form.append('files', file));
    form.append('options', JSON.stringify(files.map(() => options)));
    form.append('customerName', customerName.trim() || 'Walk-In Customer');
    form.append('customerPhone', customerPhone.trim());
    form.append('note', note.trim());
    form.append('retentionHours', String(retentionHours));
    try {
      const result = await api('/shop/jobs/manual', { method: 'POST', auth: 'shop', form });
      toast.success(`Walk-in job #${result.job.token} added. Edit or print it from the dashboard.`);
      navigate('/dashboard', { replace: true, state: { manualJobId: result.job._id } });
    } catch (error) {
      toast.error(error.message || 'Could not upload these files.');
    } finally { setBusy(false); }
  };

  return <div className="mx-auto max-w-3xl">
    <div className="mb-5 flex items-center gap-3"><button type="button" className="btn-outline btn-sm" onClick={() => navigate('/dashboard')}><ArrowLeft size={15}/> Back</button><div><h1 className="text-2xl font-extrabold">Walk-In Upload</h1><p className="text-sm text-ink-soft">Upload a file from this device, then edit and print it from the job card.</p></div></div>
    <form onSubmit={submit} className="space-y-4">
      <section className="card p-5"><h2 className="font-bold">Files from this device</h2><p className="text-xs text-ink-mute">PDF, photos, Word or TXT · Up to {MAX_FILES} files · {MAX_MB} MB per file · Files stay private.</p>
        <button type="button" onClick={() => inputRef.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }} className="mt-4 flex w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed border-brand-200 bg-brand-50/60 px-4 py-8 text-brand-700 hover:border-brand-400"><UploadCloud size={34}/><span className="mt-2 font-semibold">Choose or drop local files</span></button>
        <input ref={inputRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }}/>
        {files.length > 0 && <div className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-100">{files.map((file, index) => <div key={`${file.name}-${file.size}-${file.lastModified}`} className="flex items-center gap-3 p-3"><FileUp className="shrink-0 text-brand-600" size={18}/><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{file.name}</p><p className="text-xs text-ink-mute">{Math.max(1, Math.round(file.size / 1024))} KB</p></div><button type="button" className="btn-outline btn-sm" onClick={() => setFiles(files.filter((_, i) => i !== index))} aria-label={`Remove ${file.name}`}><Trash2 size={14}/></button></div>)}</div>}
        {files.length > 0 && <p className="mt-2 text-right text-xs text-ink-mute">{files.length} files · {(totalBytes / 1048576).toFixed(1)} MB total</p>}
      </section>
      <section className="card grid gap-4 p-5 sm:grid-cols-2"><div><label className="label">Customer name</label><input className="input" maxLength={60} value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Walk-In Customer"/></div><div><label className="label">Phone (optional)</label><input className="input" inputMode="tel" maxLength={14} value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value.replace(/[^\d+\s-]/g, ''))} placeholder="98XXXXXXXX"/></div><div><label className="label">Keep files for</label><select className="input" value={retentionHours} onChange={(e) => setRetentionHours(Number(e.target.value))}>{[1,6,12,24].map((h) => <option key={h} value={h}>{h === 24 ? '1 day' : `${h} hours`}</option>)}</select></div><div><label className="label">Note (optional)</label><input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Binding, copies, etc."/></div></section>
      <section className="card space-y-4 p-5"><div><h2 className="font-bold">Default print options</h2><p className="text-xs text-ink-mute">You can edit file-by-file from the dashboard after upload.{settings.isError ? ' Shop print defaults could not be loaded; system defaults will apply.' : ''}</p></div><div className="grid gap-3 sm:grid-cols-2"><div><label className="label">Copies</label><input type="number" min={1} max={500} className="input" value={options.copies} onChange={(e) => setOptions({ ...options, copies: Math.min(500, Math.max(1, Number(e.target.value) || 1)) })}/></div><div><label className="label">Paper size</label><select className="input" value={options.paperSize} onChange={(e) => setOptions({ ...options, paperSize: e.target.value })}>{['A4','A3','A5','Letter','Legal'].map((x) => <option key={x}>{x}</option>)}</select></div><div><label className="label">Colour</label><select className="input" value={options.color} onChange={(e) => setOptions({ ...options, color: e.target.value })}><option value="bw">Black & white</option><option value="color">Colour</option></select></div><div><label className="label">Sides</label><select className="input" value={options.sides} onChange={(e) => setOptions({ ...options, sides: e.target.value })}><option value="single">Single-sided</option><option value="double">Both sides</option></select></div><div className="sm:col-span-2"><label className="label">Page range (leave blank for all)</label><input className="input" maxLength={60} value={options.pageRange} onChange={(e) => setOptions({ ...options, pageRange: e.target.value.replace(/[^\d,\-\s]/g, '') })} placeholder="1-3,5"/></div></div></section>
      <button className="btn-primary btn-lg w-full" disabled={busy || !files.length}>{busy ? 'Uploading & creating job…' : <><Printer size={17}/> Upload walk-in job</>}</button>
    </form>
  </div>;
}
