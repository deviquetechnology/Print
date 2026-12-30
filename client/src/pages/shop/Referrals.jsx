import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Copy, Gift, UserPlus } from 'lucide-react';
import { api } from '../../lib/api';
import { dateTime } from '../../lib/format';
import Spinner from '../../components/Spinner';
import StatusBadge from '../../components/StatusBadge';

export default function Referrals() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    api('/shop/referrals', { auth: 'shop' }).then(setData).catch((e) => {
      if (e.status === 404) setError(true);
      else toast.error(e.message);
    });
  }, []);

  if (error) return <Navigate to="/dashboard" replace />;
  if (!data) return <Spinner full />;

  const referralUrl = new URL('/register', window.location.origin);
  referralUrl.searchParams.set('referral', data.code);
  const copy = async (value, label) => {
    try { await navigator.clipboard.writeText(value); toast.success(`${label} Copied`); }
    catch { toast.error(`Could Not Copy ${label}. Please Copy It Manually.`); }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div><h1 className="text-2xl font-extrabold">Refer A Shop</h1><p className="text-sm text-ink-soft">Invite another print shop. Admin verifies each referral before adding free days.</p></div>
      <div className="card space-y-4 p-5">
        <div className="flex items-start gap-3"><Gift className="mt-1 shrink-0 text-brand-600" /><div><h2 className="font-bold">Current Offer</h2><p className="mt-1 text-sm text-ink-soft">{data.offerText}</p><p className="mt-2 text-xs text-ink-mute">Default reward: {data.rewardDays} days. Final reward is set by admin when approving.</p></div></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="label">Your Referral Code</label><div className="flex gap-2"><input readOnly className="input font-mono font-bold" value={data.code} /><button type="button" className="btn-outline" onClick={() => copy(data.code, 'Referral Code')}><Copy size={15} /> Copy</button></div></div>
          <div><label className="label">Invite Link</label><div className="flex gap-2"><input readOnly className="input min-w-0" value={referralUrl.toString()} /><button type="button" className="btn-outline" onClick={() => copy(referralUrl.toString(), 'Invite Link')}><Copy size={15} /> Copy</button></div></div>
        </div>
        <p className="rounded-xl bg-brand-50 p-3 text-xs text-brand-800">Reward days are added to your subscription only after Devique Print verifies and approves the new shop.</p>
      </div>

      <div className="card overflow-x-auto">
        <div className="flex items-center gap-2 border-b border-slate-100 p-4"><UserPlus size={18} className="text-brand-600" /><h2 className="font-bold">Shops You Referred</h2></div>
        <table className="w-full min-w-[580px] text-sm">
          <thead><tr className="table-head"><th className="px-4 py-3 text-left">Shop</th><th className="text-left">Joined</th><th className="text-left">Status</th><th className="text-left">Reward</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {data.referrals.map((r) => <tr key={r._id}><td className="px-4 py-3 font-semibold">{r.referred?.name || 'Shop'}</td><td>{dateTime(r.createdAt)}</td><td><StatusBadge status={r.status === 'approved' ? 'paid' : r.status} label={r.status === 'approved' ? 'Approved' : undefined} /></td><td>{r.status === 'approved' ? `${r.rewardDays} days added` : r.status === 'rejected' ? 'Not eligible' : 'Pending verification'}</td></tr>)}
            {data.referrals.length === 0 && <tr><td colSpan={4} className="py-10 text-center text-ink-mute">No Shops Referred Yet. Share Your Code To Get Started.</td></tr>}
          </tbody>
        </table>
        <p className="px-4 pb-4 text-xs text-ink-mute"><Link to="/dashboard/support" className="text-brand-700 hover:underline">Contact support</Link> if a referral needs a review.</p>
      </div>
    </div>
  );
}
