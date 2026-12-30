import { forwardRef, useCallback, useEffect, useImperativeHandle, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';

/**
 * Image captcha from our own server (no Google keys).
 * Parent gets { captchaId, captchaText } through onChange and can call ref.current.reload().
 */
const Captcha = forwardRef(function Captcha({ onChange }, ref) {
  const [cap, setCap] = useState(null);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');

  const reload = useCallback(async () => {
    setText('');
    setErr('');
    try {
      const d = await api('/auth/captcha');
      setCap(d);
      onChange?.(d.enabled ? { captchaId: d.id, captchaText: '' } : {});
    } catch (e) {
      setErr(e.message);
    }
  }, [onChange]);

  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useImperativeHandle(ref, () => ({ reload }), [reload]);

  if (cap && !cap.enabled) return null;
  const svgUrl = cap?.svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cap.svg)}` : null;
  return (
    <div>
      <label className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-ink-soft"><ShieldCheck size={15} className="text-ink-soft" /> Type The Letters You See</label>
      <div className="flex items-center gap-3">
        <div className="grid h-16 w-[200px] shrink-0 place-items-center overflow-hidden rounded-2xl border border-indigo-100 bg-[#eef0ff] shadow-sm">
          {svgUrl ? <img src={svgUrl} alt="Captcha" className="h-16 w-[200px] select-none" draggable={false} /> : <span className="text-xs text-ink-mute">{err || 'Loading…'}</span>}
        </div>
        <button type="button" className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl border border-slate-200 bg-white text-ink shadow-sm transition hover:bg-slate-50 active:rotate-180" onClick={reload} aria-label="New Captcha" title="New Captcha"><RefreshCw size={20} /></button>
      </div>
      <input
        required
        className="input mt-2 uppercase tracking-[0.3em]"
        maxLength={6}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        placeholder="ABCDE"
        value={text}
        onChange={(e) => {
          const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
          setText(v);
          onChange?.({ captchaId: cap?.id, captchaText: v });
        }}
      />
    </div>
  );
});

export default Captcha;
