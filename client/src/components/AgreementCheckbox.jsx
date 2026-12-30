import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import Modal from './Modal';
import { api } from '../lib/api';

/**
 * Tick box under the Register form: "I have read and agree to the Terms of Service, Privacy ...".
 * The agreements come from Super Admin (Admin > Agreements). Each name opens the full text.
 * onChange(list) gets [{ id, version }] when ticked, [] when not.
 * Parent should block sign-up while `ready && !ticked` (use the `onReady` flag).
 */
export function useAgreements() {
  const [state, setState] = useState({ loading: true, list: [], error: '' });
  useEffect(() => {
    api('/auth/agreements')
      .then((d) => setState({ loading: false, list: d.agreements || [], error: '' }))
      .catch((e) => setState({ loading: false, list: [], error: e.message }));
  }, []);
  return state;
}

export const acceptedList = (list) => list.map((a) => ({ id: a.id, version: a.version }));

export function AgreementText({ agreement }) {
  return (
    <div>
      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-mute">Version {agreement.version}.0 · {new Date(agreement.publishedAt).toLocaleDateString('en-IN')}</p>
      <div className="whitespace-pre-line text-sm leading-relaxed text-ink-soft">{agreement.content}</div>
    </div>
  );
}

export default function AgreementCheckbox({ agreements, checked, onChange, disabled }) {
  const [open, setOpen] = useState(null);
  if (!agreements?.length) return null;
  const names = agreements.map((a, i) => (
    <span key={a.id}>
      {i > 0 && (i === agreements.length - 1 ? ' and ' : ', ')}
      <button type="button" className="font-semibold text-brand-700 underline-offset-2 hover:underline" onClick={() => setOpen(a)}>{a.title}</button>
    </span>
  ));
  return (
    <>
      <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition ${checked ? 'border-brand-300 bg-brand-50/60' : 'border-slate-200 bg-white'}`}>
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-brand-600"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="text-ink-soft">I Have Read And Agree To The {names}.</span>
      </label>
      <Modal open={!!open} onClose={() => setOpen(null)} title={<span className="flex items-center gap-2"><FileText size={18} className="text-brand-600" />{open?.title}</span>} wide>
        {open && (
          <>
            <AgreementText agreement={open} />
            <button type="button" className="btn-primary mt-6 w-full" onClick={() => { onChange(true); setOpen(null); }}>I Agree</button>
          </>
        )}
      </Modal>
    </>
  );
}
