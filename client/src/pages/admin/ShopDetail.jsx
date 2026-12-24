import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { api } from '../../lib/api';
import { dateOnly, dateTime, inr } from '../../lib/format';
import StatusBadge from '../../components/StatusBadge';
import Spinner from '../../components/Spinner';
import { PageHead } from './ui';

export default function ShopDetail() {
  const { id } = useParams();
  const [d, setD] = useState(null);
  const [plans, setPlans] = useState([]);
  const [days, setDays] = useState(30);
  const [planId, setPlanId] = useState('');
  const load = useCallback(() => api(`/admin/shops/${id}`, { auth: 'admin' }).then(setD).catch((e) => toast.error(e.message)), [id]);
  useEffect(() => { load(); api('/admin/plans', { auth: 'admin' }).then((r) => setPlans(r.plans)); }, [load]);
  if (!d) return <Spinner full />;
  const s = d.shop;

  const run = async (fn, msg) => { try { await fn(); toast.success(msg); load(); } catch (e) { toast.error(e.message); } };
  const extend = () => run(() => api(`/admin/shops/${id}/extend`, { method: 'POST', auth: 'admin', body: { days: Number(days) } }), `Extended By ${days} Days`);
  const assign = () => planId && run(() => api(`/admin/shops/${id}/assign-plan`, { method: 'POST', auth: 'admin', body: { planId } }), 'Plan Assigned');
  const toggle = () => run(() => api(`/admin/shops/${id}/status`, { method: 'PATCH', auth: 'admin', body: { status: s.status === 'active' ? 'suspended' : 'active' } }), 'Status Updated');
  const webUrl = `${window.location.origin}/s/${s.slug}`;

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
        </div>
        <div className="card p-5">
          <h2 className="font-bold">Subscription</h2>
          <p className={`mt-2 text-2xl font-extrabold ${s.subscription.active ? 'text-emerald-600' : 'text-amber-600'}`}>{s.subscription.active ? `${s.subscription.daysLeft} Days Left` : 'Expired'}</p>
          <p className="text-sm text-ink-soft">{s.subscriptionEndsAt ? `Till ${dateTime(s.subscriptionEndsAt)}` : 'Never Subscribed'} · {s.currentPlan?.name || 'No Plan'}</p>
          <p className="mt-1 text-xs text-ink-mute">Trial Used: {s.trialUsed ? 'Yes' : 'No'}</p>
        </div>
        <div className="card space-y-4 p-5">
          <div>
            <label className="label">Extend By Days</label>
            <div className="flex gap-2"><input type="number" min={1} max={3650} className="input" value={days} onChange={(e) => setDays(e.target.value)} /><button type="button" className="btn-primary" onClick={extend}>Extend</button></div>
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
          <p className="text-xs text-ink-mute">Days Stack On Top Of The Current End Date.</p>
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
    </div>
  );
}
