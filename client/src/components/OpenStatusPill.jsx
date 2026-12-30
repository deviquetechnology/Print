import { DoorOpen, DoorClosed, Flame } from 'lucide-react';

// Open / Closed / Busy + wait, for the shop dashboard
export default function StatusPill({ status }) {
  if (!status) return null;
  if (!status.open) return <span className="chip bg-red-50 text-red-700"><DoorClosed size={12} /> Closed{status.opensLabel ? ` · Opens ${status.opensLabel}` : ''}</span>;
  return (
    <span className={`chip ${status.busy ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
      {status.busy ? <Flame size={12} /> : <DoorOpen size={12} />} {status.busy ? 'Open · Busy' : 'Open'}{status.waitLabel ? ` · ${status.waitLabel}` : ''}
    </span>
  );
}

