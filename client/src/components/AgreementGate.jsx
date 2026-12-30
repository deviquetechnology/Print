import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { FileCheck2, LogOut } from 'lucide-react';
import { api } from '../lib/api';
import AgreementCheckbox, { acceptedList } from './AgreementCheckbox';

/**
 * Super Admin published a new version of an agreement -> the shop must accept it
 * before using the dashboard. Blocks the screen until accepted (or logout).
 */
export default function AgreementGate({ onLogout }) {
  const [pending, setPending] = useState([]);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/auth/agreements/pending', { auth: 'shop' }).then((d) => setPending(d.agreements || [])).catch(() => {});
  }, []);

  if (!pending.length) return null;

  const accept = async () => {
    setBusy(true);
    try {
      await api('/auth/agreements/accept', { method: 'POST', auth: 'shop', body: { agreements: acceptedList(pending) } });
      toast.success('Thank You. Agreement Accepted.');
      setPending([]);
    } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-ink/50 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="w-full max-w-lg rounded-t-3xl bg-white p-6 shadow-lift sm:rounded-3xl">
        <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><FileCheck2 size={24} /></div>
        <h2 className="text-lg font-extrabold">Updated Agreement</h2>
        <p className="mt-1 text-sm text-ink-soft">We Have Updated Our {pending.map((a) => `${a.title} (v${a.version}.0)`).join(', ')}. Please Read And Accept To Continue Using Your Dashboard.</p>
        <div className="mt-5"><AgreementCheckbox agreements={pending} checked={agreed} onChange={setAgreed} disabled={busy} /></div>
        <button type="button" className="btn-primary btn-lg mt-4 w-full" disabled={!agreed || busy} onClick={accept}>{busy ? 'Saving…' : 'Accept & Continue'}</button>
        <button type="button" className="mt-3 flex w-full items-center justify-center gap-2 text-sm text-ink-soft hover:text-red-600" onClick={onLogout}><LogOut size={15} /> Logout</button>
      </div>
    </div>
  );
}
