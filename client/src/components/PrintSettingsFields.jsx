import { MARGIN_LABELS } from '../lib/printFormat';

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
          <input type="number" min={10} max={400} className="input" value={v.customScale ?? defaults.customScale ?? 100}
            onChange={(e) => num('customScale', Math.min(400, Math.max(10, Number(e.target.value) || 100)))} />
        </div>
      )}
    </div>
  );
}
