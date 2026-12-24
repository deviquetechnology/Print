import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import { dateOnly } from '../../lib/format';
import StatusBadge from '../../components/StatusBadge';
import Spinner from '../../components/Spinner';
import { PageHead, Pager } from './ui';

export default function Shops() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);

  const load = useCallback(() => {
    api(`/admin/shops?q=${encodeURIComponent(q)}&status=${status}&page=${page}`, { auth: 'admin' }).then(setData).catch((e) => toast.error(e.message));
  }, [q, status, page]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  const toggle = async (s) => {
    const next = s.status === 'active' ? 'suspended' : 'active';
    if (!window.confirm(`${next === 'suspended' ? 'Suspend' : 'Activate'} ${s.name}?`)) return;
    try { await api(`/admin/shops/${s._id}/status`, { method: 'PATCH', auth: 'admin', body: { status: next } }); load(); } catch (e) { toast.error(e.message); }
  };

  return (
    <div className="mx-auto max-w-6xl">
      <PageHead title="Shops" sub={data ? `${data.total} Shops` : ''} />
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
