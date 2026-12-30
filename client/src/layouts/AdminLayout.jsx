import { useEffect, useState } from 'react';
import { NavLink, Navigate, Outlet, useNavigate } from 'react-router-dom';
import { BarChart3, Store, Layers, TicketPercent, KeyRound, Wallet, Settings, Lock, LogOut, Menu, X, MessageCircle, FileCheck2, MonitorSmartphone, HeartPulse, Gift } from 'lucide-react';
import Logo from '../components/Logo';
import Spinner from '../components/Spinner';
import toast from 'react-hot-toast';
import { api, tokens } from '../lib/api';
import { adminStats } from '../lib/adminStats';
import { ding } from '../lib/notify';
import { confirmDialog } from '../lib/dialog';

const NAV = [
  ['/admin', BarChart3, 'Dashboard', true],
  ['/admin/shops', Store, 'Shops'],
  ['/admin/health', HeartPulse, 'Shop Health'],
  ['/admin/plans', Layers, 'Plans'],
  ['/admin/coupons', TicketPercent, 'Coupons'],
  ['/admin/codes', KeyRound, 'Activation Codes'],
  ['/admin/payments', Wallet, 'Payments'],
  ['/admin/referrals', Gift, 'Referrals'],
  ['/admin/support', MessageCircle, 'Support Inbox'],
  ['/admin/agreements', FileCheck2, 'Agreements'],
  ['/admin/settings', Settings, 'Payment & Referral Settings'],
  ['/admin/sessions', MonitorSmartphone, 'Sessions & Activity'],
  ['/admin/password', Lock, 'Change Password'],
];

export default function AdminLayout() {
  const nav = useNavigate();
  const [me, setMe] = useState(undefined);
  const [pending, setPending] = useState(0);
  const [toCall, setToCall] = useState(0);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!tokens.get('admin')) return setMe(null);
    adminStats().catch(() => {}); // start the dashboard numbers together with the login check (no waterfall)
    api('/auth/me', { auth: 'admin' })
      .then((d) => setMe(d.user.role === 'superadmin' ? d.user : null))
      .catch(() => setMe(null));
    const onLogout = (e) => e.detail === 'admin' && setMe(null);
    window.addEventListener('dp:logout', onLogout);
    return () => window.removeEventListener('dp:logout', onLogout);
  }, []);

  useEffect(() => {
    if (!me) return undefined;
    // pending-payments badge; the Stats page shares the same request (see lib/adminStats)
    const tick = (fresh) => adminStats(fresh).then((s) => { setPending(s.pendingPayments); setToCall(s.inactive7 || 0); }).catch(() => {});
    tick();
    const t = setInterval(() => { if (!document.hidden) tick(true); }, 60000); // socket below pushes new payments at once
    // live: new manual UPI payment from a shop (socket.io loads after the first render, one shared connection)
    let dead = false;
    let cleanup = () => {};
    import('../lib/socket').then(({ acquireSocket }) => {
      if (dead) return;
      const { socket: sock, release } = acquireSocket('admin');
      const onPay = (p) => { ding(); toast.success(`New Payment ${p.amount ? `₹${p.amount} ` : ''}From ${p.shopName}`, { icon: '💰' }); tick(true); };
      sock.on('payment:new', onPay);
      cleanup = () => { sock.off('payment:new', onPay); release(); };
    }).catch(() => {});
    return () => { dead = true; clearInterval(t); cleanup(); };
  }, [me]);

  if (me === undefined) return <Spinner full />;
  if (me === null) return <Navigate to="/login" replace />;

  const logout = async () => {
    const ok = await confirmDialog({ title: 'Log Out?', message: 'You Will Be Signed Out Of Super Admin On This Device.', tone: 'primary', confirmText: 'Log Out' });
    if (!ok) return;
    api('/auth/logout', { method: 'POST', auth: 'admin' }).catch(() => {});
    tokens.clear('admin');
    nav('/login', { state: { loggedOut: true } });
  };
  const side = (
    <div className="flex h-full flex-col gap-6 p-5">
      <div><Logo to="/admin" /><span className="chip mt-3 bg-brand-950 text-white">Super Admin</span></div>
      <nav className="space-y-1">
        {NAV.map(([to, Icon, label, end]) => (
          <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)}
            className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${isActive ? 'bg-brand-600 text-white' : 'text-ink-soft hover:bg-slate-50'}`}>
            <Icon size={17} /> <span className="flex-1">{label}</span>
            {to === '/admin/payments' && pending > 0 && <span className="rounded-full bg-amber-400 px-2 text-xs font-bold text-white">{pending}</span>}
            {to === '/admin/health' && toCall > 0 && <span className="rounded-full bg-red-500 px-2 text-xs font-bold text-white" title="Shops To Call">{toCall}</span>}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto">
        <p className="mb-2 truncate text-xs text-ink-mute">{me.email}</p>
        <button type="button" className="btn-outline w-full" onClick={logout}><LogOut size={16} /> Logout</button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50/60">
      <aside className="fixed inset-y-0 left-0 hidden w-64 overflow-y-auto border-r border-slate-100 bg-white lg:block">{side}</aside>
      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-100 bg-white/90 px-4 py-3 backdrop-blur lg:hidden">
        <Logo to="/admin" small />
        <button type="button" onClick={() => setOpen(true)} className="p-2" aria-label="Menu"><Menu /></button>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 bg-ink/40 lg:hidden" onClick={() => setOpen(false)}>
          <aside className="h-full w-72 overflow-y-auto bg-white" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="absolute right-3 top-3 p-2" onClick={() => setOpen(false)}><X size={18} /></button>{side}
          </aside>
        </div>
      )}
      <main className="px-4 py-6 sm:px-6 lg:ml-64 lg:px-10 lg:py-8"><Outlet /></main>
    </div>
  );
}
