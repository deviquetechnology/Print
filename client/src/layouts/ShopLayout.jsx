import { useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import toast from 'react-hot-toast';
import { LayoutDashboard, QrCode, CreditCard, Settings, LogOut, Lock, Ban, Menu, X, MessageCircle, UploadCloud, BarChart3, Clock, Gift } from 'lucide-react';
import Logo from '../components/Logo';
import Spinner from '../components/Spinner';
import AgreementGate from '../components/AgreementGate';
import { useShopAuth } from '../lib/auth';
import { api, tokens } from '../lib/api';
import { dateOnly } from '../lib/format';

const NAV = [
  { to: '/dashboard', end: true, icon: LayoutDashboard, label: 'Print Jobs' },
  { to: '/dashboard/manual-upload', icon: UploadCloud, label: 'Walk-In Upload' },
  { to: '/dashboard/timing', icon: Clock, label: 'Shop Timing & Status' },
  { to: '/dashboard/reports', icon: BarChart3, label: 'Earnings Report' },
  { to: '/dashboard/qr', icon: QrCode, label: 'Shop QR & Poster' },
  { to: '/dashboard/billing', icon: CreditCard, label: 'Plan & Billing' },
  { to: '/dashboard/settings', icon: Settings, label: 'Settings' },
  { to: '/dashboard/support', icon: MessageCircle, label: 'Support' },
];

export function SubscriptionExpired({ shop }) {
  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <div className="mx-auto grid h-16 w-16 place-items-center rounded-3xl bg-amber-50 text-amber-600"><Lock size={30} /></div>
      <h1 className="mt-5 text-2xl font-extrabold">Subscription Expired</h1>
      <p className="mt-2 text-ink-soft">
        {shop?.subscription?.endsAt ? `Your Plan Ended On ${dateOnly(shop.subscription.endsAt)}.` : 'You Do Not Have An Active Plan Yet.'} Customers See
        &quot;Shop Not Active&quot; On Your Upload Page Until You Renew.
      </p>
      <Link to="/dashboard/billing" className="btn-primary btn-lg mt-7">Renew Now</Link>
    </div>
  );
}

function Suspended({ reason }) {
  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <div className="mx-auto grid h-16 w-16 place-items-center rounded-3xl bg-red-50 text-red-600"><Ban size={30} /></div>
      <h1 className="mt-5 text-2xl font-extrabold">Shop Suspended</h1>
      <p className="mt-2 text-ink-soft">Your Shop Has Been Suspended By Devique Print. Please Contact Support At info@deviquetechnology.in.</p>
      {reason && <p className="mx-auto mt-4 max-w-md rounded-2xl border border-red-100 bg-red-50/60 px-4 py-3 text-sm text-red-700"><span className="font-semibold">Reason:</span> {reason}</p>}
      <Link to="/dashboard/support" className="btn-outline mt-6">Contact Support</Link>
    </div>
  );
}

export default function ShopLayout() {
  const { user, shop, loading, signOut, refresh } = useShopAuth();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [referralsEnabled, setReferralsEnabled] = useState(null);
  useEffect(() => {
    let active = true;
    let errorShown = false;
    const refreshReferralStatus = () => api('/public/referrals').then((d) => {
      if (active) setReferralsEnabled(!!d.enabled);
    }).catch((error) => {
      if (active && !errorShown) {
        errorShown = true;
        toast.error(`Referral Settings Could Not Load: ${error.message}`);
      }
    });
    refreshReferralStatus();
    const interval = setInterval(() => { if (!document.hidden) refreshReferralStatus(); }, 60000);
    window.addEventListener('focus', refreshReferralStatus);
    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener('focus', refreshReferralStatus);
    };
  }, []);
  if (loading) return <Spinner full />;
  if (!user || !tokens.get('shop')) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;

  const isBilling = loc.pathname.startsWith('/dashboard/billing');
  const isSettings = loc.pathname.startsWith('/dashboard/settings');
  const isSupport = loc.pathname.startsWith('/dashboard/support');
  const isReports = loc.pathname.startsWith('/dashboard/reports'); // old earnings stay readable after the plan ends
  let content = <Outlet context={{ shop, refresh }} />;
  if (shop?.status === 'suspended' && !isSettings && !isSupport) content = <Suspended reason={shop?.suspendedReason} />;
  else if (!shop?.subscription?.active && !isBilling && !isSettings && !isReports) content = <SubscriptionExpired shop={shop} />;


  const sidebar = (
    <div className="flex h-full flex-col gap-6 p-5">
      <Logo to="/dashboard" />
      <div className="rounded-2xl bg-brand-50 p-3.5">
        <p className="truncate text-sm font-bold">{shop?.name}</p>
        <p className="mt-0.5 text-xs text-ink-soft">
          {shop?.subscription?.active ? `${shop.subscription.daysLeft} Days Left · Till ${dateOnly(shop.subscription.endsAt)}` : 'No Active Plan'}
        </p>
      </div>
      <nav className="space-y-1">
        {((referralsEnabled ?? shop?.referralEnabled) ? [...NAV.slice(0, 6), { to: '/dashboard/referrals', icon: Gift, label: 'Refer A Shop' }, ...NAV.slice(6)] : NAV).map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setOpen(false)}
            className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${isActive ? 'bg-brand-600 text-white shadow-soft' : 'text-ink-soft hover:bg-slate-50'}`}>
            <n.icon size={18} /> {n.label}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto space-y-2">
        <button type="button" onClick={signOut} className="btn-outline w-full"><LogOut size={16} /> Logout</button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50/60">
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r border-slate-100 bg-white lg:block">{sidebar}</aside>
      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-100 bg-white/90 px-4 py-3 backdrop-blur lg:hidden">
        <Logo to="/dashboard" small />
        <button type="button" onClick={() => setOpen(true)} className="rounded-xl p-2" aria-label="Menu"><Menu /></button>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 bg-ink/40 lg:hidden" onClick={() => setOpen(false)}>
          <aside className="h-full w-72 bg-white" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="absolute right-3 top-3 rounded-full bg-white p-2" onClick={() => setOpen(false)}><X size={18} /></button>
            {sidebar}
          </aside>
        </div>
      )}
      <main className="px-4 py-6 sm:px-6 lg:ml-64 lg:px-10 lg:py-8">{content}</main>
      <AgreementGate onLogout={signOut} />
    </div>
  );
}
