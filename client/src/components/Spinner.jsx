export default function Spinner({ full = false, className = '' }) {
  const el = <span className={`inline-block h-6 w-6 animate-spin rounded-full border-[3px] border-brand-100 border-t-brand-600 ${className}`} />;
  if (!full) return el;
  return <div className="grid min-h-[60vh] place-items-center">{el}</div>;
}
