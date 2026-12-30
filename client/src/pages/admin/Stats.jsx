import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Store, BadgeCheck, IndianRupee, Printer, Hourglass, Ban, PhoneCall } from 'lucide-react';
import { adminStats } from '../../lib/adminStats';
import { inr } from '../../lib/format';
import Spinner from '../../components/Spinner';
import { PageHead } from './ui';

export default function Stats() {
  const [s, setS] = useState(null);
  useEffect(() => { adminStats().then(setS).catch(() => {}); }, []);
  if (!s) return <Spinner full />;
  const cards = [
    [Store, 'Total Shops', s.shops, '/admin/shops'],
    [BadgeCheck, 'Active Subscriptions', s.activeSubs, '/admin/shops'],
    [IndianRupee, 'Total Revenue', inr(s.revenue), '/admin/payments'],
    [Printer, 'Jobs Today', s.jobsToday],
    [Hourglass, 'Pending UPI Payments', s.pendingPayments, '/admin/payments'],
    [Ban, 'Suspended Shops', s.suspended, '/admin/shops'],
    [PhoneCall, 'Shops To Call (7+ Days Idle)', s.inactive7 ?? 0, '/admin/health'],
  ];
  return (
    <div className="mx-auto max-w-6xl">
      <PageHead title="Dashboard" sub="Devique Print Overview" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(([I, l, v, to]) => {
          const inner = (
            <div className="card flex items-center gap-4 p-5 transition hover:shadow-lift">
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><I size={22} /></div>
              <div><p className="text-xs font-semibold uppercase text-ink-mute">{l}</p><p className="font-display text-2xl font-extrabold">{v}</p></div>
            </div>
          );
          return to ? <Link key={l} to={to}>{inner}</Link> : <div key={l}>{inner}</div>;
        })}
      </div>
      {s.revenueByMethod?.length > 0 && (
        <div className="card mt-6 p-5">
          <h2 className="mb-3 font-bold">Revenue By Method</h2>
          <div className="flex flex-wrap gap-6">
            {s.revenueByMethod.map((r) => <div key={r._id}><p className="text-xs uppercase text-ink-mute">{r._id === 'upi' ? 'Manual UPI' : r._id}</p><p className="font-bold">{inr(r.total)} <span className="text-xs font-normal text-ink-mute">({r.count})</span></p></div>)}
          </div>
        </div>
      )}
    </div>
  );
}
