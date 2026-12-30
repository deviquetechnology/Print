import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  Monitor, Smartphone, Tablet, HelpCircle, ShieldCheck, ShieldAlert, ShieldX, LogIn, LogOut, KeyRound, UserPlus, Ban, CheckCircle2,
  MailWarning, Search, RefreshCw, Activity, Wifi, Users, Store, AlertTriangle, MapPin, Globe, Clock, X, ExternalLink, Repeat,
} from 'lucide-react';
import { api } from '../../lib/api';
import { dateTime, timeAgo } from '../../lib/format';
import Spinner from '../../components/Spinner';
import Modal from '../../components/Modal';
import StatusBadge from '../../components/StatusBadge';
import { confirmDialog, askDialog } from '../../lib/dialog';
import { PageHead, Pager, shopStatusDialog } from './ui';

const DEVICE_ICON = { desktop: Monitor, mobile: Smartphone, tablet: Tablet, unknown: HelpCircle };
const METHOD = { password: 'Email + Password', google: 'Google Sign-In', otp: 'Password + Email Code', register: 'New Registration', password_change: 'After Password Change' };
const END_REASON = {
  logout: ['Logged Out', 'bg-slate-100 text-ink-soft'],
  replaced: ['New Login Elsewhere', 'bg-amber-50 text-amber-700'],
  revoked: ['Signed Out By Admin', 'bg-red-50 text-red-600'],
  revoked_all: ['All Devices Signed Out', 'bg-red-50 text-red-600'],
  password_changed: ['Password Changed', 'bg-violet-50 text-violet-700'],
  password_reset: ['Password Reset', 'bg-violet-50 text-violet-700'],
  suspended: ['Shop Suspended', 'bg-red-50 text-red-600'],
  expired: ['Expired', 'bg-slate-100 text-ink-mute'],
};
const ACTION = {
  login: [LogIn, 'Logged In', 'bg-emerald-50 text-emerald-600'],
  register: [UserPlus, 'Registered', 'bg-brand-50 text-brand-600'],
  logout: [LogOut, 'Logged Out', 'bg-slate-100 text-ink-soft'],
  login_failed: [ShieldX, 'Wrong Password', 'bg-red-50 text-red-600'],
  login_otp_sent: [MailWarning, 'Email Code Asked', 'bg-amber-50 text-amber-600'],
  session_replaced: [Repeat, 'Signed Out (New Device)', 'bg-amber-50 text-amber-600'],
  session_revoked: [ShieldAlert, 'Device Signed Out By Admin', 'bg-red-50 text-red-600'],
  sessions_revoked_all: [ShieldAlert, 'All Devices Signed Out', 'bg-red-50 text-red-600'],
  password_changed: [KeyRound, 'Password Changed', 'bg-violet-50 text-violet-600'],
  password_reset: [KeyRound, 'Password Reset', 'bg-violet-50 text-violet-600'],
  shop_suspended: [Ban, 'Shop Suspended', 'bg-red-50 text-red-600'],
  shop_activated: [CheckCircle2, 'Shop Activated', 'bg-emerald-50 text-emerald-600'],
};

const roleChip = (role) => (role === 'superadmin'
  ? <span className="chip bg-ink text-white">Super Admin</span>
  : <span className="chip bg-brand-50 text-brand-700">Shop Owner</span>);

function Stat({ icon: Icon, label, value, tone = 'text-ink' }) {
  return (
    <div className="card flex items-center gap-3 p-4">
      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-50 text-ink-soft"><Icon size={18} /></div>
      <div className="min-w-0"><p className={`text-xl font-extrabold leading-none ${tone}`}>{value ?? '—'}</p><p className="mt-1 truncate text-xs font-medium text-ink-mute">{label}</p></div>
    </div>
  );
}

function SessionStatus({ s }) {
  if (s.live) {
    return s.online
      ? <span className="chip bg-emerald-50 text-emerald-700"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Online</span>
      : <span className="chip bg-slate-100 text-ink-soft">Idle</span>;
  }
  const [label, cls] = END_REASON[s.endReason] || ['Ended', 'bg-slate-100 text-ink-mute'];
  return <span className={`chip ${cls}`}>{label}</span>;
}

function SessionRow({ s, active, onInspect }) {
  const Icon = DEVICE_ICON[s.deviceType] || HelpCircle;
  return (
    <tr onClick={() => onInspect(s)} className={`cursor-pointer align-top transition ${active ? 'bg-brand-50/60' : 'hover:bg-slate-50/70'}`}>
      <td className="px-4 py-3.5">
        <div className="flex items-center gap-2">
          <p className="truncate font-semibold">{s.user?.name || 'Deleted User'}</p>
          {s.current && <span className="chip bg-brand-600 text-white">This Device</span>}
        </div>
        <p className="truncate text-xs text-ink-mute">{s.shop?.name || (s.role === 'superadmin' ? 'Super Admin' : '—')} · {s.user?.email}</p>
      </td>
      <td className="py-3.5 pr-3">
        <p className="flex items-center gap-1.5 font-medium"><Icon size={15} className="shrink-0 text-ink-mute" /> <span className="truncate">{s.browser}</span></p>
        <p className="truncate text-xs text-ink-mute">{s.os} · {s.deviceType}</p>
      </td>
      <td className="py-3.5 pr-3">
        <p className="truncate font-mono text-xs font-semibold">{s.lastIp || '—'}</p>
        <p className="truncate text-xs text-ink-mute">{s.location}</p>
      </td>
      <td className="py-3.5 pr-3">
        <p className="whitespace-nowrap font-medium">{timeAgo(s.live ? s.lastSeenAt : s.endedAt)}</p>
        <p className="whitespace-nowrap text-xs text-ink-mute">Started {timeAgo(s.createdAt)}</p>
      </td>
      <td className="py-3.5 pr-4 text-right"><SessionStatus s={s} /></td>
    </tr>
  );
}

function Detail({ k, v, mono }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <dt className="shrink-0 text-ink-mute">{k}</dt>
      <dd className={`min-w-0 break-words text-right font-semibold ${mono ? 'font-mono text-xs' : ''}`}>{v || '—'}</dd>
    </div>
  );
}

function ActivityItem({ a, compact }) {
  const [Icon, label, cls] = ACTION[a.action] || [Activity, a.action, 'bg-slate-100 text-ink-soft'];
  const byAdmin = a.actor && a.target && String(a.actor._id) !== String(a.target._id);
  return (
    <li className="flex gap-3 py-3">
      <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${cls}`}><Icon size={16} /></div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className="text-sm font-semibold">{label}{!compact && a.target && <span className="font-normal text-ink-soft"> · {a.target.name}</span>}</p>
          <p className="whitespace-nowrap text-xs text-ink-mute" title={dateTime(a.createdAt)}>{timeAgo(a.createdAt)}</p>
        </div>
        {!compact && (a.shop || a.target) && <p className="truncate text-xs text-ink-mute">{a.shop?.name || 'Super Admin'}{a.target?.email ? ` · ${a.target.email}` : ''}</p>}
        {byAdmin && <p className="text-xs text-ink-soft">By {a.actor.name}</p>}
        {(a.note || a.ip || a.device) && <p className="mt-0.5 break-words text-xs text-ink-soft">{[a.note, a.device, a.ip].filter(Boolean).join(' · ')}</p>}
      </div>
    </li>
  );
}

function Inspector({ id, onClose, onChanged, inModal = false }) {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState('');
  const load = useCallback(() => {
    api(`/admin/sessions/${id}`, { auth: 'admin' }).then(setD).catch((e) => { toast.error(e.message); onClose(); });
  }, [id, onClose]);
  useEffect(() => { setD(null); load(); }, [load]);

  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); load(); onChanged(); } catch (e) { toast.error(e.message); } finally { setBusy(''); }
  };

  if (!d) return <div className="grid h-full min-h-[320px] place-items-center"><Spinner /></div>;
  const s = d.session;
  const Icon = DEVICE_ICON[s.deviceType] || HelpCircle;
  const isShop = s.role === 'shopkeeper' && s.shop;

  const revoke = async () => {
    const r = await askDialog({
      title: 'Sign Out This Device?',
      message: `${s.user?.name} Will Be Logged Out On ${s.browser} (${s.os}) Right Away.`,
      tone: 'security',
      details: [['IP', s.lastIp || '—'], ['Location', s.location], ['Last Active', timeAgo(s.lastSeenAt)]],
      input: { label: 'Note (Optional)', placeholder: 'e.g. Unknown Device' },
      confirmText: 'Sign Out Device',
    });
    if (!r) return;
    run('revoke', async () => {
      await api(`/admin/sessions/${s._id}/revoke`, { method: 'POST', auth: 'admin', body: { reason: r.value || undefined } });
      toast.success('Device Signed Out');
    });
  };
  const revokeAll = async () => {
    const self = s.current;
    const r = await askDialog({
      title: self ? 'Sign Out Your Other Devices?' : `Sign Out ${s.user?.name} Everywhere?`,
      message: self ? 'Every Super Admin Login Except This One Will End.' : 'Every Device Of This Account Is Logged Out. They Must Log In Again.',
      tone: 'danger',
      input: { label: 'Note (Optional)', placeholder: 'e.g. Password Leaked' },
      confirmText: 'Sign Out All',
    });
    if (!r) return;
    run('all', async () => {
      const res = await api(`/admin/sessions/user/${s.user._id}/revoke-all`, { method: 'POST', auth: 'admin', body: { reason: r.value || undefined } });
      toast.success(`${res.count} Device(s) Signed Out`);
    });
  };
  const shopStatus = async () => {
    const body = await shopStatusDialog(s.shop);
    if (!body) return;
    run('shop', async () => {
      const res = await api(`/admin/sessions/shop/${s.shop._id}/status`, { method: 'POST', auth: 'admin', body });
      toast.success(body.status === 'suspended' ? `Shop Suspended${res.signedOut ? ` · ${res.signedOut} Device(s) Signed Out` : ''}` : 'Shop Activated');
    });
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-3 border-b border-slate-100 p-5">
        <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-slate-50 text-ink"><Icon size={22} /></div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-bold">{s.user?.name || 'Deleted User'}</p>
          <p className="truncate text-xs text-ink-mute">{s.user?.email}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">{roleChip(s.role)}<SessionStatus s={s} />{s.current && <span className="chip bg-brand-600 text-white">This Device</span>}</div>
        </div>
        {!inModal && <button type="button" onClick={onClose} className="rounded-full p-1.5 text-ink-mute hover:bg-slate-100" aria-label="Close"><X size={18} /></button>}
      </div>

      <div className="space-y-5 p-5">
        {isShop && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-slate-50/60 p-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 truncate text-sm font-semibold"><Store size={14} /> {s.shop.name}</p>
              <p className="truncate text-xs text-ink-mute">/{s.shop.slug}</p>
              {s.shop.status === 'suspended' && s.shop.suspendedReason && <p className="mt-1 text-xs text-red-600">{s.shop.suspendedReason}</p>}
            </div>
            <div className="flex shrink-0 items-center gap-2"><StatusBadge status={s.shop.status} /><Link to={`/admin/shops/${s.shop._id}`} className="rounded-lg p-1.5 text-ink-mute hover:bg-white" title="Open Shop"><ExternalLink size={15} /></Link></div>
          </div>
        )}

        <section>
          <p className="label">Device</p>
          <dl className="divide-y divide-slate-100 text-sm">
            <Detail k="Browser" v={`${s.browser}${s.browserVersion ? ` ${s.browserVersion}` : ''}`} />
            <Detail k="System" v={`${s.os} · ${s.device}`} />
            <Detail k="Sign-In Method" v={METHOD[s.method] || s.method} />
          </dl>
        </section>

        <section>
          <p className="label">Network</p>
          <dl className="divide-y divide-slate-100 text-sm">
            <Detail k="Last IP" v={s.lastIp} mono />
            {s.ip && s.ip !== s.lastIp && <Detail k="Login IP" v={s.ip} mono />}
            <Detail k="Location" v={s.location} />
          </dl>
          <p className="mt-1 flex items-center gap-1 text-[11px] text-ink-mute"><MapPin size={11} /> Approximate, from the network (city level). Not GPS.</p>
        </section>

        <section>
          <p className="label">Timeline</p>
          <dl className="divide-y divide-slate-100 text-sm">
            <Detail k="Signed In" v={dateTime(s.createdAt)} />
            <Detail k="Last Active" v={`${timeAgo(s.lastSeenAt)} · ${dateTime(s.lastSeenAt)}`} />
            {s.live ? <Detail k="Expires" v={dateTime(s.expiresAt)} /> : <>
              <Detail k="Ended" v={dateTime(s.endedAt)} />
              <Detail k="Why" v={(END_REASON[s.endReason] || ['Ended'])[0]} />
              {s.endedBy && String(s.endedBy._id) !== String(s.user?._id) && <Detail k="By" v={s.endedBy.name} />}
              {s.endNote && <Detail k="Note" v={s.endNote} />}
            </>}
          </dl>
        </section>

        <details className="group rounded-xl border border-slate-100 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-semibold text-ink-soft">Full User Agent</summary>
          <p className="mt-2 break-all font-mono text-[11px] text-ink-mute">{s.userAgent || '—'}</p>
        </details>

        <section className="space-y-2">
          <p className="label">Actions</p>
          {s.live && !s.current && (
            <button type="button" className="btn w-full bg-ink text-white hover:bg-brand-950" disabled={!!busy} onClick={revoke}>
              <LogOut size={15} /> {busy === 'revoke' ? 'Signing Out…' : 'Sign Out This Device'}
            </button>
          )}
          {s.user && (d.otherLive > 0 || (s.live && !s.current)) && (
            <button type="button" className="btn-outline w-full" disabled={!!busy} onClick={revokeAll}>
              <ShieldAlert size={15} /> {busy === 'all' ? 'Working…' : s.current ? `Sign Out My Other Devices (${d.otherLive})` : `Sign Out All Devices${d.otherLive ? ` (${d.otherLive + (s.live ? 1 : 0)})` : ''}`}
            </button>
          )}
          {isShop && (
            <button type="button" className={s.shop.status === 'suspended' ? 'btn-soft w-full' : 'btn-danger w-full'} disabled={!!busy} onClick={shopStatus}>
              {s.shop.status === 'suspended' ? <><CheckCircle2 size={15} /> Activate Shop</> : <><Ban size={15} /> Suspend Shop</>}
            </button>
          )}
          {s.current && <p className="rounded-xl bg-brand-50 px-3 py-2 text-xs text-brand-800">This Is The Device You Are Using. Use Logout To End It.</p>}
        </section>

        <section>
          <p className="label">Recent Activity Of This Account</p>
          {d.activity.length ? <ul className="divide-y divide-slate-100">{d.activity.map((a) => <ActivityItem key={a._id} a={a} compact />)}</ul>
            : <p className="py-4 text-center text-sm text-ink-mute">No Activity Yet</p>}
        </section>
      </div>
    </div>
  );
}

function EmptyInspector() {
  return (
    <div className="grid h-full min-h-[360px] place-items-center p-8 text-center">
      <div>
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-slate-50 text-ink-soft"><ShieldCheck size={26} /></div>
        <p className="mt-4 font-bold">Select A Session</p>
        <p className="mt-1 text-sm text-ink-mute">Click Any Row To See The Device, Network, Timeline And Sign-Out / Suspend Options.</p>
      </div>
    </div>
  );
}

function useWide() {
  const q = '(min-width: 1280px)';
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

export default function Sessions() {
  const [tab, setTab] = useState('active');
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [group, setGroup] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [summary, setSummary] = useState(null);
  const [sel, setSel] = useState(null);
  const [spin, setSpin] = useState(false);
  const wide = useWide();

  const load = useCallback(async (quiet) => {
    if (!quiet) setData(null);
    setSpin(true);
    try {
      const path = tab === 'activity'
        ? `/admin/sessions/activity?q=${encodeURIComponent(q)}&group=${group}&page=${page}`
        : `/admin/sessions?status=${tab}&q=${encodeURIComponent(q)}&role=${role}&page=${page}`;
      const [list, sum] = await Promise.all([api(path, { auth: 'admin' }), api('/admin/sessions/summary', { auth: 'admin' })]);
      setData(list);
      setSummary(sum);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setSpin(false);
    }
  }, [tab, q, role, group, page]);

  useEffect(() => { const t = setTimeout(() => load(), 250); return () => clearTimeout(t); }, [load]);
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) load(true); }, 30000);
    return () => clearInterval(t);
  }, [load]);

  const switchTab = (t) => { setTab(t); setPage(1); setSel(null); };
  const closeSel = useCallback(() => setSel(null), []);
  const refreshQuiet = useCallback(() => load(true), [load]);

  const tabs = useMemo(() => [
    ['active', 'Active Sessions', summary?.active],
    ['ended', 'Signed Out History'],
    ['activity', 'Activity Log'],
  ], [summary]);

  const confirmLogoutOthers = async () => {
    const mine = data?.items?.find((s) => s.current);
    if (!mine) return toast.error('Open The Active Sessions Tab First');
    const ok = await confirmDialog({ title: 'Sign Out Your Other Devices?', message: 'Every Super Admin Login Except This Browser Will End Right Away.', tone: 'security', confirmText: 'Sign Out Others' });
    if (!ok) return null;
    try {
      const r = await api(`/admin/sessions/user/${mine.user._id}/revoke-all`, { method: 'POST', auth: 'admin', body: {} });
      toast.success(`${r.count} Other Device(s) Signed Out`);
      load(true);
    } catch (e) { toast.error(e.message); }
    return null;
  };

  return (
    <div className="mx-auto max-w-7xl">
      <PageHead title="Sessions & Activity" sub="Every Login Device, Its IP And Location, And A Full Security Log. Sign Out Any Device Or Suspend A Shop.">
        {tab === 'active' && <button type="button" className="btn-outline" onClick={confirmLogoutOthers}><ShieldAlert size={16} /> Sign Out My Other Devices</button>}
        <button type="button" className="btn-outline" onClick={() => load(true)} aria-label="Refresh"><RefreshCw size={16} className={spin ? 'animate-spin' : ''} /></button>
      </PageHead>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Stat icon={Activity} label="Active Sessions" value={summary?.active} />
        <Stat icon={Wifi} label="Online Now (5 Min)" value={summary?.online} tone="text-emerald-600" />
        <Stat icon={ShieldCheck} label="Admin Devices" value={summary?.admins} />
        <Stat icon={Users} label="Shop Devices" value={summary?.shopkeepers} />
        <Stat icon={AlertTriangle} label="Wrong Passwords (24h)" value={summary?.failed24h} tone={summary?.failed24h ? 'text-amber-600' : 'text-ink'} />
        <Stat icon={Ban} label="Suspended Shops" value={summary?.suspendedShops} tone={summary?.suspendedShops ? 'text-red-600' : 'text-ink'} />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="seg w-full sm:w-auto">
          {tabs.map(([k, label, n]) => (
            <button key={k} type="button" data-active={tab === k} onClick={() => switchTab(k)} className="whitespace-nowrap">
              {label}{n ? <span className="ml-1.5 rounded-full bg-brand-100 px-1.5 text-[11px] text-brand-700">{n}</span> : null}
            </button>
          ))}
        </div>
        <div className="relative min-w-[220px] flex-1">
          <Search size={16} className="absolute left-3 top-3 text-ink-mute" />
          <input className="input pl-9" placeholder="Search Name, Email, Shop Or IP" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
        {tab === 'activity' ? (
          <select className="input w-auto" value={group} onChange={(e) => { setGroup(e.target.value); setPage(1); }}>
            <option value="">All Events</option><option value="logins">Logins / Logouts</option><option value="security">Security Alerts</option><option value="admin">Admin Actions</option>
          </select>
        ) : (
          <select className="input w-auto" value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }}>
            <option value="">Everyone</option><option value="shopkeeper">Shop Owners</option><option value="superadmin">Super Admin</option>
          </select>
        )}
      </div>

      {tab === 'activity' ? (
        <div className="card px-5">
          {!data ? <div className="py-16"><Spinner /></div>
            : data.items.length ? <ul className="divide-y divide-slate-100">{data.items.map((a) => <ActivityItem key={a._id} a={a} />)}</ul>
              : <p className="py-14 text-center text-sm text-ink-mute">No Activity Found</p>}
        </div>
      ) : (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="card overflow-hidden">
            {!data ? <div className="py-16"><Spinner /></div> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] table-fixed text-sm">
                  <colgroup><col className="w-[32%]" /><col className="w-[20%]" /><col className="w-[20%]" /><col className="w-[15%]" /><col className="w-[13%]" /></colgroup>
                  <thead>
                    <tr className="table-head border-b border-slate-100 bg-slate-50/50">
                      <th className="px-4 py-3">User / Shop</th><th className="py-3"><span className="inline-flex items-center gap-1"><Monitor size={12} /> Device</span></th>
                      <th className="py-3"><span className="inline-flex items-center gap-1"><Globe size={12} /> IP / Location</span></th>
                      <th className="py-3"><span className="inline-flex items-center gap-1"><Clock size={12} /> {tab === 'active' ? 'Last Active' : 'Ended'}</span></th>
                      <th className="py-3 pr-4 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.items.map((s) => <SessionRow key={s._id} s={s} active={sel === s._id} onInspect={(x) => setSel(x._id)} />)}
                    {data.items.length === 0 && <tr><td colSpan={5} className="py-14 text-center text-ink-mute">{tab === 'active' ? 'No Active Sessions' : 'No Signed Out Sessions In The Last 30 Days'}</td></tr>}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          {wide && (
            <aside className="card sticky top-6 max-h-[calc(100vh-3rem)] overflow-y-auto">
              {sel ? <Inspector id={sel} onClose={closeSel} onChanged={refreshQuiet} /> : <EmptyInspector />}
            </aside>
          )}
        </div>
      )}
      {data && <Pager page={data.page} total={data.total} limit={data.limit} onPage={setPage} />}

      {!wide && (
        <Modal open={!!sel} onClose={closeSel} title="Session Details">
          {sel && <div className="-mx-5 -mb-5 sm:-mx-6 sm:-mb-6"><Inspector id={sel} onClose={closeSel} onChanged={refreshQuiet} inModal /></div>}
        </Modal>
      )}
    </div>
  );
}
