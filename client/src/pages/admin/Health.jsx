import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Search, Download, PhoneCall, HeartPulse, Snowflake, AlertTriangle, Sparkles, CalendarClock, CalendarX2, BellOff, RotateCcw } from 'lucide-react';
import { api, downloadBlob } from '../../lib/api';
import { dateOnly, timeAgo } from '../../lib/format';
import Spinner from '../../components/Spinner';
import { PageHead, Pager } from './ui';
import { HealthBadge, CallButtons, LogCallModal, OUTCOMES } from './healthUi';

const TABS = [
  ['call', 'To Call', PhoneCall, 'call', 'bg-red-50 text-red-600'],
  ['inactive', 'Inactive', AlertTriangle, 'inactive', 'bg-red-50 text-red-600'],
  ['never', 'Never Used', Sparkles, 'never', 'bg-violet-50 text-violet-700'],
  ['cooling', 'Cooling (2+ Days)', Snowflake, 'cooling', 'bg-amber-50 text-amber-700'],
  ['healthy', 'Healthy', HeartPulse, 'healthy', 'bg-emerald-50 text-emerald-700'],
  ['snoozed', 'Snoozed', BellOff, 'snoozed', 'bg-slate-100 text-ink-soft'],
  ['expiring', 'Plan Ends In 7 Days', CalendarClock, 'expiring', 'bg-amber-50 text-amber-700'],
  ['lapsed', 'Expired (Last 30 Days)', CalendarX2, 'lapsed', 'bg-slate-100 text-ink-soft'],
];

const ago = (d) => (d ? timeAgo(d) : 'Never');

export default function Health() {
  const [days, setDays] = useState(7);
  const [segment, setSegment] = useState('call');
  const [plan, setPlan] = useState('active');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [logFor, setLogFor] = useState(null);

  const qs = `days=${days}&segment=${segment}&plan=${plan}&q=${encodeURIComponent(q)}`;
  const load = useCallback(() => {
    api(`/admin/health?${qs}&page=${page}`, { auth: 'admin' }).then(setData).catch((e) => toast.error(e.message));
  }, [qs, page]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  const exportCsv = () => downloadBlob(`/admin/health/export.csv?${qs}`, 'admin', 'shop-health.csv').catch((e) => toast.error(e.message));
  const unsnooze = async (s) => {
    try { await api(`/admin/health/shops/${s._id}/snooze`, { method: 'DELETE', auth: 'admin' }); toast.success('Back On The Call List'); load(); } catch (e) { toast.error(e.message); }
  };
  const go = (seg) => { setSegment(seg); setPage(1); };
  const sum = data?.summary || {};
  const planNote = plan === 'active' ? 'Shops With A Running Plan' : 'All Active Shops (Any Plan)';

  return (
    <div className="mx-auto max-w-6xl">
      <PageHead title="Shop Health" sub={`Call Shops That Stopped Printing Before They Churn · ${planNote}`}>
        <button type="button" className="btn-outline" onClick={exportCsv}><Download size={16} /> Export Call List</button>
      </PageHead>

      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['call', 'To Call Now', sum.call, `No Job For ${days}+ Days`, 'text-red-600'],
          ['cooling', 'Cooling', sum.cooling, `Idle 2–${days} Days`, 'text-amber-600'],
          ['healthy', 'Healthy', sum.healthy, 'Job In Last 2 Days', 'text-emerald-600'],
          ['expiring', 'Plan Ending Soon', sum.expiring, 'Within 7 Days', 'text-brand-700'],
        ].map(([seg, label, n, hint, color]) => (
          <button type="button" key={seg} onClick={() => go(seg)}
            className={`card p-4 text-left transition hover:shadow-lift ${segment === seg ? 'ring-2 ring-brand-600' : ''}`}>
            <p className="text-xs font-semibold uppercase text-ink-mute">{label}</p>
            <p className={`font-display text-3xl font-extrabold ${color}`}>{n ?? '–'}</p>
            <p className="text-xs text-ink-mute">{hint}</p>
          </button>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {TABS.map(([seg, label, Icon, key, cls]) => (
          <button type="button" key={seg} onClick={() => go(seg)}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${segment === seg ? 'bg-brand-600 text-white' : 'bg-white text-ink-soft ring-1 ring-slate-200 hover:bg-slate-50'}`}>
            <Icon size={13} /> {label}
            {sum[key] !== undefined && <span className={`rounded-full px-1.5 ${segment === seg ? 'bg-white/20 text-white' : cls}`}>{sum[key]}</span>}
          </button>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-[240px] flex-1"><Search size={16} className="absolute left-3 top-3 text-ink-mute" /><input className="input pl-9" placeholder="Search Name, Slug, City, Email, Phone" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
        <select className="input w-auto" value={days} onChange={(e) => { setDays(Number(e.target.value)); setPage(1); }} title="Inactive After">
          {[3, 5, 7, 14, 30].map((d) => <option key={d} value={d}>Inactive After {d} Days</option>)}
        </select>
        <select className="input w-auto" value={plan} onChange={(e) => { setPlan(e.target.value); setPage(1); }} disabled={segment === 'expiring' || segment === 'lapsed'}>
          <option value="active">Running Plan Only</option><option value="all">Any Plan</option>
        </select>
      </div>

      {!data ? <Spinner full /> : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[920px] text-sm">
            <thead><tr className="table-head border-b border-slate-100"><th className="px-4 py-3">Shop</th><th>Owner / Contact</th><th>Last Print Job</th><th>Last Dashboard Visit</th><th>Plan</th><th>Last Call</th><th className="px-4 text-right">Action</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((s) => (
                <tr key={s._id} className="align-top hover:bg-slate-50/60">
                  <td className="px-4 py-3">
                    <Link to={`/admin/shops/${s._id}`} className="font-semibold text-brand-700 hover:underline">{s.name}</Link>
                    <p className="text-xs text-ink-mute">/{s.slug}{s.city ? ` · ${s.city}` : ''}</p>
                    <div className="mt-1"><HealthBadge health={s.health} /></div>
                  </td>
                  <td className="py-3">
                    <p className="font-medium">{s.owner?.name || '—'}</p>
                    <div className="mt-1"><CallButtons phone={s.phone} ownerName={s.owner?.name} shopName={s.name} small /></div>
                  </td>
                  <td className="py-3">
                    <p className={s.health === 'inactive' || s.health === 'never' ? 'font-semibold text-red-600' : ''}>{s.lastJobAt ? `${s.idleDays} Days Ago` : 'Never'}</p>
                    <p className="text-xs text-ink-mute">{s.lastJobAt ? dateOnly(s.lastJobAt) : `Joined ${dateOnly(s.createdAt)}`} · {s.jobsLifetime} Jobs</p>
                  </td>
                  <td className="py-3"><p>{ago(s.lastSeenAt)}</p></td>
                  <td className="py-3">
                    <p>{s.plan || '—'}</p>
                    <p className={`text-xs ${s.subscription.active ? 'text-ink-mute' : 'text-amber-600'}`}>{s.subscription.active ? `${s.subscription.daysLeft}d Left` : `Ended ${dateOnly(s.subscriptionEndsAt)}`}</p>
                  </td>
                  <td className="max-w-[200px] py-3">
                    {s.followUp ? (
                      <>
                        <p className="font-medium">{OUTCOMES[s.followUp.outcome] || s.followUp.outcome}</p>
                        <p className="text-xs text-ink-mute">{timeAgo(s.followUp.at)}{s.followUp.byName ? ` · ${s.followUp.byName}` : ''}</p>
                        {s.followUp.note && <p className="mt-0.5 line-clamp-2 text-xs text-ink-soft">{s.followUp.note}</p>}
                        {s.followUp.snoozedUntil && new Date(s.followUp.snoozedUntil) > new Date() && <p className="text-xs text-ink-mute">Hidden Till {dateOnly(s.followUp.snoozedUntil)}</p>}
                      </>
                    ) : <span className="text-xs text-ink-mute">Not Called Yet</span>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex flex-col items-end gap-1.5">
                      <button type="button" className="btn-primary btn-sm" onClick={() => setLogFor(s)}><PhoneCall size={14} /> Log Call</button>
                      {segment === 'snoozed' && <button type="button" className="btn-outline btn-sm" onClick={() => unsnooze(s)}><RotateCcw size={13} /> Unsnooze</button>}
                    </div>
                  </td>
                </tr>
              ))}
              {data.items.length === 0 && <tr><td colSpan={7} className="py-10 text-center text-ink-mute">{segment === 'call' ? 'Nobody To Call. Every Shop Printed Recently.' : 'No Shops Here'}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={data.page} total={data.total} limit={data.limit} onPage={setPage} />}
      <p className="mt-4 text-xs text-ink-mute">Activity = Any Print Job (Customer QR Upload Or Walk-In). Suspended Shops Are Not Listed. Older Shops Show Activity From The Jobs Still Stored When This Feature Was Added.</p>

      <LogCallModal shop={logFor} onClose={() => setLogFor(null)} onSaved={() => { setLogFor(null); load(); }} />
    </div>
  );
}
