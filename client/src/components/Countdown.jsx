import { useEffect, useState } from 'react';
import { Timer } from 'lucide-react';

// One shared timer per interval for every countdown on the page (instead of one timer per job card)
const tickers = new Map();
function subscribe(interval, fn) {
  let t = tickers.get(interval);
  if (!t) {
    t = { subs: new Set(), id: null };
    t.id = setInterval(() => { const n = Date.now(); t.subs.forEach((f) => f(n)); }, interval);
    tickers.set(interval, t);
  }
  t.subs.add(fn);
  return () => {
    t.subs.delete(fn);
    if (!t.subs.size) { clearInterval(t.id); tickers.delete(interval); }
  };
}

export function useNow(interval = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => subscribe(interval, setNow), [interval]);
  return now;
}

export default function Countdown({ to, compact = false }) {
  const now = useNow(1000);
  const ms = new Date(to) - now;
  if (ms <= 0) return <span className="chip bg-slate-100 text-ink-mute"><Timer size={12} /> Expired</span>;
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const urgent = ms < 30 * 60000;
  const text = compact ? `${h}h ${String(m).padStart(2, '0')}m` : `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  return (
    <span className={`chip ${urgent ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-700'}`}>
      <Timer size={12} /> {text}
    </span>
  );
}
