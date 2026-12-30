import { confirmDialog, askDialog } from '../../lib/dialog';

export function PageHead({ title, sub, children }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-2xl font-extrabold">{title}</h1>{sub && <p className="text-sm text-ink-soft">{sub}</p>}</div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

export function Toggle({ checked, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={!!checked} aria-label={typeof label === 'string' ? label : undefined} onClick={() => onChange(!checked)} className="flex items-center gap-3 text-sm font-semibold">
      <span aria-hidden="true" className={`relative h-6 w-11 rounded-full transition ${checked ? 'bg-brand-600' : 'bg-slate-200'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${checked ? 'left-[22px]' : 'left-0.5'}`} />
      </span>
      {label}
    </button>
  );
}

export function Pager({ page, total, limit, onPage }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (pages <= 1) return null;
  return (
    <div className="mt-4 flex items-center justify-end gap-2 text-sm">
      <button type="button" className="btn-outline btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</button>
      <span className="text-ink-soft">Page {page} / {pages}</span>
      <button type="button" className="btn-outline btn-sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  );
}

export const toDateInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

// shared with Shop Detail + Sessions page
export async function shopStatusDialog(s) {
  if (s.status === 'suspended') {
    const ok = await confirmDialog({ title: `Activate ${s.name}?`, message: 'The Shop Can Log In And Take Print Jobs Again (If Its Plan Is Active).', tone: 'success', confirmText: 'Activate Shop' });
    return ok ? { status: 'active' } : null;
  }
  const r = await askDialog({
    title: `Suspend ${s.name}?`,
    message: 'Customers See "Shop Not Active" And The Owner Can Not Use The Dashboard Until You Activate It Again.',
    tone: 'danger',
    input: { label: 'Reason (Shown To The Shop)', placeholder: 'e.g. Payment Pending, Misuse Reported…', multiline: true, maxLength: 240 },
    checkbox: { label: 'Sign Out All Devices Now', hint: 'Ends every active login of this shop immediately.', defaultChecked: true },
    confirmText: 'Suspend Shop',
  });
  return r ? { status: 'suspended', reason: r.value || undefined, signOut: r.checked } : null;
}

