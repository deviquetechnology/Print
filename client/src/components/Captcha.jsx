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
      <label className="label flex items-center gap-1.5"><ShieldCheck size={14} className="text-brand-600" /> Type The Letters You See</label>
      <div className="flex items-center gap-2">
        <div className="grid h-14 w-40 shrink-0 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-brand-50">
          {svgUrl ? <img src={svgUrl} alt="Captcha" className="h-14 w-40 select-none" draggable={false} /> : <span className="text-xs text-ink-mute">{err || 'Loading…'}</span>}
        </div>
        <button type="button" className="btn-outline h-11 w-11 shrink-0 p-0" onClick={reload} aria-label="New Captcha" title="New Captcha"><RefreshCw size={16} /></button>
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
