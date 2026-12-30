import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Plus } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import { dateOnly } from '../../lib/format';
import StatusBadge from '../../components/StatusBadge';
import Spinner from '../../components/Spinner';
import Modal from '../../components/Modal';
import { PageHead, Pager, shopStatusDialog } from './ui';

const EMPTY = { ownerName: '', shopName: '', email: '', phone: '', password: '', city: '', planId: '' };

function AddShopModal({ open, onClose, onCreated }) {
  const [f, setF] = useState(EMPTY);
  const [plans, setPlans] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) api('/admin/plans', { auth: 'admin' }).then((r) => setPlans(r.plans)).catch(() => {}); }, [open]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await api('/admin/shops', { method: 'POST', auth: 'admin', body: f });
      toast.success(`Shop Added: /${d.shop.slug}`);
      setF(EMPTY);
      onCreated(d.shop);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Add Shop">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <div><label className="label">Owner Name</label><input className="input" required minLength={2} value={f.ownerName} onChange={set('ownerName')} /></div>
        <div><label className="label">Shop Name</label><input className="input" required minLength={2} value={f.shopName} onChange={set('shopName')} /></div>
        <div><label className="label">Email (Login)</label><input type="email" className="input" required value={f.email} onChange={set('email')} /></div>
        <div><label className="label">Phone</label><input className="input" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="98XXXXXXXX" /></div>
        <div><label className="label">Password</label><input className="input" required minLength={8} value={f.password} onChange={set('password')} placeholder="Min 8, Letter + Number" /></div>
        <div><label className="label">City</label><input className="input" value={f.city} onChange={set('city')} /></div>
        <div className="sm:col-span-2">
          <label className="label">Assign Plan (Optional)</label>
          <select className="input" value={f.planId} onChange={set('planId')}>
            <option value="">No Plan (Shop Starts Expired)</option>
            {plans.map((p) => <option key={p._id} value={p._id}>{p.name} · {p.durationDays} Days{p.active ? '' : ' (Disabled)'}</option>)}
          </select>
        </div>
        <p className="text-xs text-ink-mute sm:col-span-2">Share The Email And Password With The Shop Owner. They Can Change The Password After Login.</p>
        <div className="flex justify-end gap-2 sm:col-span-2">
          <button type="button" className="btn-outline" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? 'Adding…' : 'Add Shop'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function Shops() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    api(`/admin/shops?q=${encodeURIComponent(q)}&status=${status}&page=${page}`, { auth: 'admin' }).then(setData).catch((e) => toast.error(e.message));
  }, [q, status, page]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  const toggle = async (s) => {
    const body = await shopStatusDialog(s);
    if (!body) return;
    try {
      const r = await api(`/admin/shops/${s._id}/status`, { method: 'PATCH', auth: 'admin', body });
      toast.success(body.status === 'suspended' ? `${s.name} Suspended${r.signedOut ? ` · ${r.signedOut} Device(s) Signed Out` : ''}` : `${s.name} Activated`);
      load();
    } catch (e) { toast.error(e.message); }
  };

  return (
    <div className="mx-auto max-w-6xl">
      <PageHead title="Shops" sub={data ? `${data.total} Shops` : ''}>
        <button type="button" className="btn-primary" onClick={() => setAdding(true)}><Plus size={16} /> Add Shop</button>
      </PageHead>
      <AddShopModal open={adding} onClose={() => setAdding(false)} onCreated={() => { setAdding(false); load(); }} />
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-[240px] flex-1"><Search size={16} className="absolute left-3 top-3 text-ink-mute" /><input className="input pl-9" placeholder="Search Name, Slug, City, Email, Phone" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
        <select className="input w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All</option><option value="active">Active Plan</option><option value="expired">Expired / No Plan</option><option value="suspended">Suspended</option>
        </select>
      </div>
      {!data ? <Spinner full /> : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead><tr className="table-head border-b border-slate-100"><th className="px-4 py-3">Shop</th><th>Owner</th><th>Plan</th><th>Valid Till</th><th>Status</th><th className="px-4 text-right">Action</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((s) => (
                <tr key={s._id} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3"><Link to={`/admin/shops/${s._id}`} className="font-semibold text-brand-700 hover:underline">{s.name}</Link><p className="text-xs text-ink-mute">/{s.slug}{s.city ? ` · ${s.city}` : ''}</p></td>
                  <td><p>{s.owner?.name}</p><p className="text-xs text-ink-mute">{s.owner?.email}</p></td>
                  <td>{s.currentPlan?.name || '—'}</td>
                  <td>{s.subscription.active ? <span>{dateOnly(s.subscriptionEndsAt)} <span className="text-xs text-ink-mute">({s.subscription.daysLeft}d)</span></span> : <span className="text-amber-600">Expired</span>}</td>
                  <td><StatusBadge status={s.status} /></td>
                  <td className="px-4 text-right"><button type="button" className={s.status === 'active' ? 'btn-danger btn-sm' : 'btn-soft btn-sm'} onClick={() => toggle(s)}>{s.status === 'active' ? 'Suspend' : 'Activate'}</button></td>
                </tr>
              ))}
              {data.items.length === 0 && <tr><td colSpan={6} className="py-10 text-center text-ink-mute">No Shops Found</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={data.page} total={data.total} limit={data.limit} onPage={setPage} />}
    </div>
  );
}
