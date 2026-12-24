const MAP = {
  pending: 'bg-amber-50 text-amber-700',
  printed: 'bg-brand-50 text-brand-700',
  done: 'bg-emerald-50 text-emerald-700',
  expired: 'bg-slate-100 text-ink-mute',
  deleted: 'bg-slate-100 text-ink-mute',
  paid: 'bg-emerald-50 text-emerald-700',
  rejected: 'bg-red-50 text-red-600',
  failed: 'bg-red-50 text-red-600',
  created: 'bg-slate-100 text-ink-mute',
  active: 'bg-emerald-50 text-emerald-700',
  suspended: 'bg-red-50 text-red-600',
  // customer payment status on jobs
  unpaid: 'bg-red-50 text-red-600',
  claimed: 'bg-amber-50 text-amber-700',
  verified: 'bg-emerald-50 text-emerald-700',
  at_shop: 'bg-brand-50 text-brand-700',
  none: 'bg-slate-100 text-ink-mute',
};

export default function StatusBadge({ status, label }) {
  const s = String(status || '');
  return <span className={`chip ${MAP[s] || 'bg-slate-100 text-ink-soft'}`}>{label || s.charAt(0).toUpperCase() + s.slice(1)}</span>;
}
