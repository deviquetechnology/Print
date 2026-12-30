// Shared bits for Super Admin -> Shop Health and Shop Detail
import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Phone, MessageCircle } from 'lucide-react';
import Modal from '../../components/Modal';
import { api } from '../../lib/api';

export const OUTCOMES = {
  reached: 'Talked To Owner',
  no_answer: 'No Answer',
  call_back: 'Call Back Later',
  will_use: 'Will Start Using Again',
  not_interested: 'Not Interested',
  issue: 'Has A Problem / Complaint',
};

// suggested snooze per outcome (days the shop stays off the call list)
const SNOOZE = { reached: 7, no_answer: 1, call_back: 2, will_use: 7, not_interested: 30, issue: 3 };

export const HEALTH = {
  healthy: ['Healthy', 'bg-emerald-50 text-emerald-700'],
  cooling: ['Cooling', 'bg-amber-50 text-amber-700'],
  inactive: ['Inactive', 'bg-red-50 text-red-600'],
  never: ['Never Used', 'bg-violet-50 text-violet-700'],
  new: ['New', 'bg-brand-50 text-brand-700'],
};

export function HealthBadge({ health }) {
  const [label, cls] = HEALTH[health] || [health, 'bg-slate-100 text-ink-soft'];
  return <span className={`chip ${cls}`}>{label}</span>;
}

// 10 digit Indian mobile -> +91XXXXXXXXXX
const intl = (p = '') => {
  const d = String(p).replace(/\D/g, '');
  if (d.length === 10) return `91${d}`;
  return d;
};

export function CallButtons({ phone, ownerName, shopName, small = false }) {
  if (!phone) return <span className="text-xs text-ink-mute">No Phone</span>;
  const n = intl(phone);
  const text = `Namaste ${ownerName || ''}, Devique Print se baat kar rahe hain. ${shopName} pe kuch din se koi print job nahi aaya – koi problem ho to batayein, hum help kar denge.`;
  const cls = small ? 'btn-outline btn-sm' : 'btn-outline';
  return (
    <div className="flex flex-wrap gap-1.5">
      <a href={`tel:+${n}`} className={cls} title={`Call ${phone}`}><Phone size={14} /> {phone}</a>
      <a href={`https://wa.me/${n}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" className={cls} title="WhatsApp"><MessageCircle size={14} /></a>
    </div>
  );
}

export function LogCallModal({ shop, onClose, onSaved }) {
  const [outcome, setOutcome] = useState('reached');
  const [note, setNote] = useState('');
  const [snooze, setSnooze] = useState(SNOOZE.reached);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (shop) { setOutcome('reached'); setNote(''); setSnooze(SNOOZE.reached); } }, [shop]);
  const pick = (o) => { setOutcome(o); setSnooze(SNOOZE[o] ?? 0); };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/admin/health/shops/${shop._id}/follow-up`, { method: 'POST', auth: 'admin', body: { outcome, note, snoozeDays: Number(snooze) || 0 } });
      toast.success('Call Logged');
      onSaved?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={!!shop} onClose={() => !busy && onClose()} title={shop ? `Log Call · ${shop.name}` : ''}>
      {shop && (
        <form onSubmit={save} className="space-y-4">
          <div>
            <label className="label">Outcome</label>
            <div className="grid gap-2 sm:grid-cols-2">
              {Object.entries(OUTCOMES).map(([k, l]) => (
                <button type="button" key={k} onClick={() => pick(k)}
                  className={`rounded-xl border px-3 py-2 text-left text-sm font-semibold transition ${outcome === k ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 hover:bg-slate-50'}`}>{l}</button>
              ))}
            </div>
          </div>
          <div>
            <label className="label">Note</label>
            <textarea className="input min-h-[80px]" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Printer Kharab Tha, Next Week Se Start Karenge" />
          </div>
          <div>
            <label className="label">Hide From Call List For</label>
            <select className="input" value={snooze} onChange={(e) => setSnooze(e.target.value)}>
              {[0, 1, 2, 3, 7, 14, 30, 60].map((d) => <option key={d} value={d}>{d === 0 ? 'Do Not Hide' : `${d} Day${d > 1 ? 's' : ''}`}</option>)}
            </select>
            <p className="mt-1 text-xs text-ink-mute">If The Shop Is Still Inactive After This, It Comes Back On The List. A New Print Job Clears The Snooze.</p>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
            <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save Call'}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
