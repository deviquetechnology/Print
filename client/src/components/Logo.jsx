import { Link } from 'react-router-dom';

export default function Logo({ to = '/', small = false }) {
  return (
    <Link to={to} className="flex items-center gap-2.5">
      <img src="/favicon.svg" alt="" className={small ? 'h-8 w-8' : 'h-9 w-9'} />
      <span className="leading-tight">
        <span className="block font-display text-[17px] font-extrabold text-ink">Devique Print</span>
        {!small && <span className="block text-[10.5px] font-medium text-ink-mute">By Devique Technology</span>}
      </span>
    </Link>
  );
}
