import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ArrowLeft, ExternalLink, Minus, Plus, Trash2, AlertTriangle, PhoneCall } from 'lucide-react';
import Modal from '../../components/Modal';
import { api } from '../../lib/api';
import { dateOnly, dateTime, inr } from '../../lib/format';
import StatusBadge from '../../components/StatusBadge';
import Spinner from '../../components/Spinner';
import { PageHead, shopStatusDialog } from './ui';
import { confirmDialog } from '../../lib/dialog';
import { CallButtons, LogCallModal, OUTCOMES } from './healthUi';

export default function ShopDetail() {
  const { id } = useParams();
  const [d, setD] = useState(null);
  const [plans, setPlans] = useState([]);
  const [days, setDays] = useState(30);
  const [planId, setPlanId] = useState('');
  const [del, setDel] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [logging, setLogging] = useState(false);
  const navigate = useNavigate();
  const load = useCallback(() => api(`/admin/shops/${id}`, { auth: 'admin' }).then(setD).catch((e) => toast.error(e.message)), [id]);
  useEffect(() => { load(); api('/admin/plans', { auth: 'admin' }).then((r) => setPlans(r.plans)); }, [load]);
  if (!d) return <Spinner full />;
  const s = d.shop;

  const run = async (fn, msg) => { try { await fn(); toast.success(msg); load(); } catch (e) { toast.error(e.message); } };
  const adjust = async (sign) => {
    const n = Math.abs(Number(days) || 0);
    if (!n) return toast.error('Enter Days');
    if (sign < 0 && !(await confirmDialog({ title: `Remove ${n} Days?`, message: `From ${s.name}. If It Reaches Today, The Plan Expires.`, tone: 'warning', confirmText: 'Remove Days' }))) return null;
    return run(() => api(`/admin/shops/${id}/adjust`, { method: 'POST', auth: 'admin', body: { days: sign * n } }), sign > 0 ? `Added ${n} Days` : `Removed ${n} Days`);
  };
  const deleteShop = async () => {
    setDeleting(true);
    try {
      const r = await api(`/admin/shops/${id}?confirm=${encodeURIComponent(s.slug)}`, { method: 'DELETE', auth: 'admin' });
      toast.success(`Shop Deleted · ${r.deleted.jobs} Jobs Removed${r.fileErrors ? ` · ${r.fileErrors} Files Retry Later` : ''}`);
      navigate('/admin/shops');
    } catch (e) {
      toast.error(e.message);
      setDeleting(false);
    }
  };
  const assign = () => planId && run(() => api(`/admin/shops/${id}/assign-plan`, { method: 'POST', auth: 'admin', body: { planId } }), 'Plan Assigned');
  const toggle = async () => {
    const body = await shopStatusDialog(s);
    if (body) run(() => api(`/admin/shops/${id}/status`, { method: 'PATCH', auth: 'admin', body }), body.status === 'suspended' ? 'Shop Suspended' : 'Shop Activated');
  };
  const webUrl = `${window.location.origin}/s/${s.slug}`;
  const idle = s.lastJobAt ? Math.floor((Date.now() - new Date(s.lastJobAt)) / 86400000) : null;

  return (
    <div className="mx-auto max-w-6xl">
      <Link to="/admin/shops" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-soft hover:text-brand-700"><ArrowLeft size={15} /> All Shops</Link>
      <PageHead title={s.name} sub={`/${s.slug}`}>
        <a href={webUrl} target="_blank" rel="noreferrer" className="btn-outline"><ExternalLink size={15} /> Upload Page</a>
        <button type="button" onClick={toggle} className={s.status === 'active' ? 'btn-danger' : 'btn-soft'}>{s.status === 'active' ? 'Suspend Shop' : 'Activate Shop'}</button>
      </PageHead>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card space-y-2 p-5 text-sm">
          <h2 className="mb-2 font-bold">Details</h2>
          <p><span className="text-ink-mute">Owner:</span> {s.owner?.name}</p>
          <p><span className="text-ink-mute">Email:</span> {s.owner?.email}</p>
          <p><span className="text-ink-mute">Phone:</span> {s.phone || s.owner?.phone || '—'}</p>
          <p><span className="text-ink-mute">City:</span> {s.city || '—'}</p>
          <p><span className="text-ink-mute">Registered:</span> {dateOnly(s.createdAt)}</p>
          <p><span className="text-ink-mute">Last Login:</span> {dateTime(s.owner?.lastLoginAt)}</p>
          <p><span className="text-ink-mute">Jobs:</span> {d.jobsTotal} Total · {d.jobsToday} Today</p>
          <p className="flex items-center gap-2"><span className="text-ink-mute">Status:</span> <StatusBadge status={s.status} /></p>
          {s.status === 'suspended' && s.suspendedReason && <p className="rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700"><span className="font-semibold">Suspended:</span> {s.suspendedReason}</p>}
        </div>
        <div className="card p-5">
          <h2 className="font-bold">Subscription</h2>
          <p className={`mt-2 text-2xl font-extrabold ${s.subscription.active ? 'text-emerald-600' : 'text-amber-600'}`}>{s.subscription.active ? `${s.subscription.daysLeft} Days Left` : 'Expired'}</p>
          <p className="text-sm text-ink-soft">{s.subscriptionEndsAt ? `Till ${dateTime(s.subscriptionEndsAt)}` : 'Never Subscribed'} · {s.currentPlan?.name || 'No Plan'}</p>
          <p className="mt-1 text-xs text-ink-mute">Trial Used: {s.trialUsed ? 'Yes' : 'No'}</p>
        </div>
        <div className="card space-y-4 p-5">
          <div>
            <label className="label">Membership Days</label>
            <div className="flex gap-2">
              <input type="number" min={1} max={3650} className="input" value={days} onChange={(e) => setDays(e.target.value)} />
              <button type="button" className="btn-primary" title="Add Days" onClick={() => adjust(1)}><Plus size={15} /> Add</button>
              <button type="button" className="btn-danger" title="Remove Days" onClick={() => adjust(-1)}><Minus size={15} /> Remove</button>
            </div>
          </div>
          <div>
            <label className="label">Assign Plan</label>
            <div className="flex gap-2">
              <select className="input" value={planId} onChange={(e) => setPlanId(e.target.value)}>
                <option value="">Select Plan</option>
                {plans.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.durationDays}d){p.active ? '' : ' – Disabled'}</option>)}
              </select>
              <button type="button" className="btn-primary" onClick={assign} disabled={!planId}>Assign</button>
            </div>
          </div>
          <p className="text-xs text-ink-mute">Added Days Stack On The Current End Date. Removing Never Goes Before Today — If It Reaches Today, The Plan Expires.</p>
        </div>
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <div className="card overflow-x-auto p-5">
          <h2 className="mb-3 font-bold">Subscription History</h2>
          <table className="w-full text-sm"><thead><tr className="table-head"><th className="py-2">Added</th><th>Source</th><th>Plan</th><th>Days</th><th>Ends</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{d.subscriptions.map((x) => <tr key={x._id}><td className="py-2">{dateOnly(x.createdAt)}</td><td className="capitalize">{x.source}</td><td>{x.plan?.name || '—'}</td><td>+{x.days}</td><td>{dateOnly(x.endsAt)}</td></tr>)}</tbody></table>
        </div>
        <div className="card overflow-x-auto p-5">
          <h2 className="mb-3 font-bold">Payments</h2>
          <table className="w-full text-sm"><thead><tr className="table-head"><th className="py-2">Date</th><th>Method</th><th>Amount</th><th>Status</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{d.payments.map((p) => <tr key={p._id}><td className="py-2">{dateOnly(p.createdAt)}</td><td className="uppercase">{p.method}</td><td>{inr(p.amount)}</td><td><StatusBadge status={p.status} /></td></tr>)}</tbody></table>
        </div>
      </div>

      <div className="card mt-6 p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-bold">Health & Follow-Up</h2>
            <p className={`text-sm ${idle === null || idle >= 7 ? 'font-semibold text-red-600' : 'text-ink-soft'}`}>
              {idle === null ? 'No Print Job Yet' : `Last Print Job ${idle === 0 ? 'Today' : `${idle} Day${idle === 1 ? '' : 's'} Ago`} (${dateTime(s.lastJobAt)})`} · {s.jobsLifetime || 0} Jobs Counted
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <CallButtons phone={s.phone || s.owner?.phone} ownerName={s.owner?.name} shopName={s.name} />
            <button type="button" className="btn-primary" onClick={() => setLogging(true)}><PhoneCall size={15} /> Log Call</button>
          </div>
        </div>
        {s.followUpLog?.length > 0 ? (
          <table className="w-full text-sm"><thead><tr className="table-head"><th className="py-2">When</th><th>Outcome</th><th>Note</th><th>By</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{s.followUpLog.map((c, i) => <tr key={i}><td className="whitespace-nowrap py-2">{dateTime(c.at)}</td><td>{OUTCOMES[c.outcome] || c.outcome}</td><td className="text-ink-soft">{c.note || '—'}</td><td>{c.byName}</td></tr>)}</tbody></table>
        ) : <p className="text-sm text-ink-mute">No Calls Logged Yet.</p>}
      </div>
      <LogCallModal shop={logging ? s : null} onClose={() => setLogging(false)} onSaved={() => { setLogging(false); load(); }} />

      <div className="card mt-6 flex flex-wrap items-center justify-between gap-4 border-red-100 p-5">
        <div>
          <h2 className="font-bold text-red-600">Delete Account</h2>
          <p className="text-sm text-ink-soft">Deletes The Shop, Its Owner Login, All Jobs And Their Files. Payment Records Are Kept (Marked Deleted Shop).</p>
        </div>
        <button type="button" className="btn-danger" onClick={() => { setConfirmText(''); setDel(true); }}><Trash2 size={15} /> Delete Shop</button>
      </div>
      <Modal open={del} onClose={() => !deleting && setDel(false)} title="Delete This Shop?">
        <div className="space-y-4">
          <p className="flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-700"><AlertTriangle size={18} className="mt-0.5 shrink-0" /> This Cannot Be Undone. {s.name}, Its Login ({s.owner?.email}), {d.jobsTotal} Jobs And All Uploaded Files Will Be Deleted.</p>
          <div>
            <label className="label">Type The Shop Link To Confirm: <span className="font-mono normal-case text-ink">{s.slug}</span></label>
            <input className="input font-mono" value={confirmText} onChange={(e) => setConfirmText(e.target.value.trim())} placeholder={s.slug} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-outline" onClick={() => setDel(false)} disabled={deleting}>Cancel</button>
            <button type="button" className="btn-primary !bg-red-600 hover:!bg-red-700" disabled={confirmText !== s.slug || deleting} onClick={deleteShop}>{deleting ? 'Deleting…' : 'Delete Forever'}</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
