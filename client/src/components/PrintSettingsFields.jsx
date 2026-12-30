import { useEffect, useState } from 'react';
import { MARGIN_LABELS } from '../lib/printFormat';

const SCALE_MIN = 25;
const SCALE_MAX = 400;

/** Bug #7: keep what the user types, clamp only on blur / Enter (typing 75 used to become 105) */
function ScaleInput({ value, onCommit }) {
  const [text, setText] = useState(String(value ?? 100));
  useEffect(() => { setText(String(value ?? 100)); }, [value]);
  const commit = () => {
    const n = Number(text);
    const clamped = Number.isFinite(n) && text.trim() !== '' ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(n))) : 100;
    setText(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };
  return (
    <input type="number" inputMode="numeric" min={SCALE_MIN} max={SCALE_MAX} className="input" value={text}
      onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
  );
}

/**
 * Font size, line height, margins, scale and orientation.
 * allowDefault -> each field gets a "Shop Default" choice (value null) for per-job overrides.
 */
export default function PrintSettingsFields({ value, onChange, allowDefault = false, defaults = {} }) {
  const v = value || {};
  const set = (k, val) => onChange({ ...v, [k]: val });
  const def = (k, label) => (allowDefault ? <option value="">Shop Default ({label ?? defaults[k]})</option> : null);
  const num = (k, raw) => set(k, raw === '' ? null : Number(raw));
  const scaleLabel = defaults.scale === 'fit' ? 'Fit' : defaults.scale === 'actual' ? '100%' : `${defaults.customScale}%`;
  const showCustom = (v.scale ?? (allowDefault ? defaults.scale : v.scale)) === 'custom';

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <label className="label">Font Size (Text Files)</label>
        <select className="input" value={v.fontSize ?? ''} onChange={(e) => num('fontSize', e.target.value)}>
          {def('fontSize', `${defaults.fontSize}pt`)}
          {[8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32].map((n) => <option key={n} value={n}>{n} pt</option>)}
        </select>
      </div>
      <div>
        <label className="label">Line Height (Text Files)</label>
        <select className="input" value={v.lineHeight ?? ''} onChange={(e) => num('lineHeight', e.target.value)}>
          {def('lineHeight')}
          {[1, 1.15, 1.25, 1.5, 1.75, 2, 2.5, 3].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </div>
      <div>
        <label className="label">Margins</label>
        <select className="input" value={v.margin ?? ''} onChange={(e) => set('margin', e.target.value || null)}>
          {def('margin', (MARGIN_LABELS[defaults.margin] || '').split(' ')[0])}
          {Object.entries(MARGIN_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <div>
        <label className="label">Orientation</label>
        <select className="input" value={v.orientation ?? ''} onChange={(e) => set('orientation', e.target.value || null)}>
          {def('orientation', defaults.orientation === 'auto' ? 'Auto' : defaults.orientation === 'landscape' ? 'Landscape' : 'Portrait')}
          <option value="auto">Auto (By Page / Photo Shape)</option>
          <option value="portrait">Portrait</option>
          <option value="landscape">Landscape</option>
        </select>
      </div>
      <div>
        <label className="label">Scale</label>
        <select className="input" value={v.scale ?? ''} onChange={(e) => set('scale', e.target.value || null)}>
          {def('scale', scaleLabel)}
          <option value="fit">Fit To Page</option>
          <option value="actual">100% (Actual Size)</option>
          <option value="custom">Custom %</option>
        </select>
      </div>
      {showCustom && (
        <div>
          <label className="label">Custom Scale %</label>
          <ScaleInput value={v.customScale ?? defaults.customScale ?? 100} onCommit={(n) => set('customScale', n)} />
        </div>
      )}
    </div>
  );
}
