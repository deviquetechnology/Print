import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { ArrowLeft, ArrowRight, Download, Eraser, Eye, KeyRound, Pencil, Printer, RotateCcw, RotateCw, Square, Trash2, Undo2, X } from 'lucide-react';
import Spinner from './Spinner';
import { applyFilters, buildEditedPdf, openSource, parseRange, renderPage, rotateCanvas } from '../lib/pdfEngine';

/**
 * Edit & Print studio for one customer file (PDF or photo).
 * Rotate, delete, reorder pages, page range, 2 / 4 pages per sheet, mask boxes (Aadhaar number),
 * B/W document mode, brightness / contrast / auto fix, password PDFs. The original file is never changed.
 */
export default function PdfStudio({ job, file, getBlob, paper = 'A4', onClose, onOutput }) {
  const [src, setSrc] = useState(null);
  const [err, setErr] = useState('');
  const [pw, setPw] = useState(null); // { retry, resolve }
  const [pwText, setPwText] = useState('');
  const [pages, setPages] = useState([]); // { index, rotate, keep, masks, textOverlays }
  const [thumbs, setThumbs] = useState({});
  const [sel, setSel] = useState(0);
  const [range, setRange] = useState('');
  const [o, setO] = useState({ nup: 1, paperOrientation: 'keep', bw: 'off', brightness: 0, contrast: 0, autoFix: false });
  const [maskColor, setMaskColor] = useState('black');
  const [busy, setBusy] = useState('');
  const [preview, setPreview] = useState(null);
  const [textMode, setTextMode] = useState(false);
  const [textBox, setTextBox] = useState(null);
  const [textValue, setTextValue] = useState('');

  useEffect(() => () => {
    if (preview?.url) URL.revokeObjectURL(preview.url);
  }, [preview]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const blob = await getBlob();
        const s = await openSource(file, blob, (retry) => new Promise((resolve) => { setPwText(''); setPw({ retry, resolve }); }));
        if (!alive) return;
        setPw(null);
        setSrc(s);
        setPages(s.pages.map((_, i) => ({ index: i, rotate: 0, keep: true, masks: [], textOverlays: [] })));
        for (let i = 0; i < s.pages.length && alive; i += 1) {
          // eslint-disable-next-line no-await-in-loop
          const c = await renderPage(s, i, s.pages.length > 30 ? 30 : 45);
          if (alive) setThumbs((t) => ({ ...t, [i]: c.toDataURL('image/jpeg', 0.7) }));
        }
      } catch (e) { if (alive) { setPw(null); setErr(e.message); } }
    })();
    return () => { alive = false; };
  }, [file, getBlob]);

  const cur = pages[sel];
  const upd = (i, patch) => setPages((list) => list.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const rot = (i, d) => upd(i, { rotate: (pages[i].rotate + d + 360) % 360 });
  const rotAll = (d) => setPages((list) => list.map((p) => ({ ...p, rotate: (p.rotate + d + 360) % 360 })));
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= pages.length) return;
    setPages((list) => { const n = [...list]; [n[i], n[j]] = [n[j], n[i]]; return n; });
    setSel(j);
  };
  const dropPage = (from, to) => {
    if (from === to || from < 0 || to < 0 || from >= pages.length || to >= pages.length) return;
    setPages((list) => {
      const n = [...list]; const [item] = n.splice(from, 1); n.splice(to, 0, item); return n;
    });
    setSel(to);
  };
  const applyRange = (text) => {
    setRange(text);
    const set = parseRange(text, pages.length);
    setPages((list) => list.map((p) => ({ ...p, keep: set ? set.has(p.index) : true })));
  };
  const kept = pages.filter((p) => p.keep);

  const build = async (action) => {
    setBusy(action);
    try {
      const blob = await buildEditedPdf(src, kept, { ...o, paper });
      if (action === 'preview') setPreview({ blob, url: URL.createObjectURL(blob) });
      else await onOutput(blob, action);
    } catch (e) { toast.error(e.message); } finally { setBusy(''); }
  };
  const outputPreview = async (action) => {
    setBusy(action);
    try { await onOutput(preview.blob, action); } catch (e) { toast.error(e.message); } finally { setBusy(''); }
  };

  return (
    <div className="fixed inset-0 z-[55] flex flex-col bg-slate-100">
      {preview && (
        <div className="fixed inset-0 z-[56] flex flex-col bg-slate-100">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-3">
            <button type="button" className="btn-outline btn-sm" onClick={() => setPreview(null)}><X size={14} /> Back To Editor</button>
            <p className="min-w-0 flex-1 truncate text-sm font-semibold">Edited Preview · Token #{job.token} · {file.originalName}</p>
            <button type="button" className="btn-outline btn-sm" disabled={!!busy} onClick={() => outputPreview('download')}><Download size={14} /> {busy === 'download' ? 'Saving…' : 'Save PDF'}</button>
            <button type="button" className="btn-primary btn-sm" disabled={!!busy} onClick={() => outputPreview('print')}><Printer size={14} /> {busy === 'print' ? 'Preparing…' : 'Print'}</button>
          </div>
          <iframe title="Edited PDF preview" src={preview.url} className="min-h-0 flex-1 bg-white" />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-3">
        <button type="button" className="btn-outline btn-sm" onClick={onClose}><X size={14} /> Close</button>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">Edit & Print · Token #{job.token} · {file.originalName}</p>
        {src && <span className="text-xs text-ink-mute">{kept.length} Of {pages.length} Pages · {Math.ceil(kept.length / o.nup)} Sheet{Math.ceil(kept.length / o.nup) > 1 ? 's' : ''}</span>}
        <button type="button" className="btn-outline btn-sm" disabled={!src || !!busy || !kept.length} onClick={() => build('preview')}><Eye size={14} /> {busy === 'preview' ? 'Making…' : 'Preview PDF'}</button>
        <button type="button" className="btn-outline btn-sm" disabled={!src || !!busy || !kept.length} onClick={() => build('download')}><Download size={14} /> {busy === 'download' ? 'Making…' : 'Save PDF'}</button>
        <button type="button" className="btn-primary btn-sm" disabled={!src || !!busy || !kept.length} onClick={() => build('print')}><Printer size={14} /> {busy === 'print' ? 'Making…' : 'Print'}</button>
      </div>

      {pw && (
        <div className="grid flex-1 place-items-center p-4">
          <form className="card w-full max-w-sm space-y-3 p-6" onSubmit={(e) => { e.preventDefault(); pw.resolve(pwText); setPw(null); }}>
            <KeyRound className="text-brand-600" />
            <h3 className="font-bold">PDF Password {pw.retry && <span className="text-sm text-red-600">· Wrong, Try Again</span>}</h3>
            <input autoFocus className="input" value={pwText} onChange={(e) => setPwText(e.target.value.toUpperCase())} placeholder="e.g. DHAN2008" />
            <p className="text-xs text-ink-mute">e-Aadhaar: First 4 Letters Of Name In CAPITALS + Birth Year (YYYY). Example: Name Suresh Kumar, Born 1990 → SURE1990. Ask The Customer If It Does Not Open.</p>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-outline" onClick={() => { pw.resolve(null); setPw(null); }}>Cancel</button>
              <button className="btn-primary" disabled={!pwText}>Open</button>
            </div>
          </form>
        </div>
      )}
      {!pw && err && <p className="p-6 text-center text-sm text-red-600">{err}</p>}
      {!pw && !err && !src && <Spinner full />}

      {src && (
        <div className="grid min-h-0 flex-1 lg:grid-cols-[1fr_320px]">
          <div className="flex min-h-0 flex-col">
            <div className="flex gap-2 overflow-x-auto border-b border-slate-200 bg-white p-3">
              {pages.map((p, i) => (
                <button type="button" key={`${p.index}-${i}`} draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); }}
                  onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); dropPage(Number(e.dataTransfer.getData('text/plain')), i); }} onClick={() => setSel(i)}
                  className={`relative shrink-0 rounded-lg border-2 p-1 ${i === sel ? 'border-brand-500' : 'border-transparent'} ${p.keep ? '' : 'opacity-30'}`}>
                  <div className="grid h-24 w-24 place-items-center">
                    {thumbs[p.index] ? <img src={thumbs[p.index]} alt="" className="max-h-24 max-w-24 shadow" style={{ transform: `rotate(${p.rotate}deg)` }} /> : <Spinner />}
                  </div>
                  <span className="absolute left-1 top-1 rounded bg-slate-900/80 px-1 text-[10px] text-white">{p.index + 1}</span>
                  {p.masks.length > 0 && <span className="absolute right-1 top-1 rounded bg-black px-1 text-[10px] text-white">■ {p.masks.length}</span>}
                </button>
              ))}
            </div>
            {cur && <PageCanvas src={src} page={cur} filters={o} maskColor={maskColor} textMode={textMode}
              onMasks={(masks) => upd(sel, { masks })}
              onTextBox={(box) => { setTextBox(box); setTextMode(false); setTextValue(''); }}
              onRemoveText={(i) => upd(sel, { textOverlays: cur.textOverlays.filter((_, j) => j !== i) })} />}
          </div>

          <div className="min-h-0 space-y-5 overflow-y-auto border-l border-slate-200 bg-white p-4 text-sm">
            {cur && (
              <section>
                <p className="label">Page {cur.index + 1}</p>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className="btn-outline btn-sm" onClick={() => rot(sel, -90)} title="Rotate Left"><RotateCcw size={14} /></button>
                  <button type="button" className="btn-outline btn-sm" onClick={() => rot(sel, 90)} title="Rotate Right"><RotateCw size={14} /></button>
                  <button type="button" className="btn-outline btn-sm" onClick={() => move(sel, -1)} title="Move Earlier"><ArrowLeft size={14} /></button>
                  <button type="button" className="btn-outline btn-sm" onClick={() => move(sel, 1)} title="Move Later"><ArrowRight size={14} /></button>
                  <button type="button" className={`btn-sm ${cur.keep ? 'btn-danger' : 'btn-soft'}`} onClick={() => upd(sel, { keep: !cur.keep })}>{cur.keep ? <><Trash2 size={14} /> Remove</> : <><Undo2 size={14} /> Keep</>}</button>
                </div>
              </section>
            )}
            <section>
              <p className="label">All Pages</p>
              <div className="flex gap-1.5">
                <button type="button" className="btn-outline btn-sm" onClick={() => rotAll(-90)}><RotateCcw size={14} /> All Left</button>
                <button type="button" className="btn-outline btn-sm" onClick={() => rotAll(90)}><RotateCw size={14} /> All Right</button>
              </div>
            </section>
            {pages.length > 1 && (
              <section>
                <label className="label">Page Range (Print Only These)</label>
                <input className="input" value={range} onChange={(e) => applyRange(e.target.value)} placeholder={`e.g. 2-5, 7  (1-${pages.length})`} />
              </section>
            )}
            <section>
              <label className="label">Pages Per Sheet (Saves Paper)</label>
              <div className="grid grid-cols-3 gap-1.5">
                {[1, 2, 4].map((n) => <button type="button" key={n} className={`btn-sm ${o.nup === n ? 'btn-primary' : 'btn-outline'}`} onClick={() => setO({ ...o, nup: n })}>{n} Per Sheet</button>)}
              </div>
            </section>
            <section>
              <label className="label">Paper Orientation After Rotation</label>
              <select className="input" value={o.paperOrientation} onChange={(e) => setO({ ...o, paperOrientation: e.target.value })}>
                <option value="keep">Keep Original Page Direction</option>
                <option value="auto">Auto · Match Rotated Photo</option>
                <option value="portrait">Portrait · Keep Page Upright</option>
                <option value="landscape">Landscape</option>
              </select>
              <p className="mt-1 text-xs text-ink-mute">Keep Original prevents rotation from auto-changing the sheet direction. All modes fit the full photo without cropping.</p>
            </section>
            <section>
              <p className="label">Mask / Hide (Drag On The Page)</p>
              <p className="mb-2 text-xs text-ink-mute">Masked Aadhaar: Drag A Box Over The First 8 Digits Of The Aadhaar Number (Front And Back). Click A Box To Remove It.</p>
              <div className="flex gap-1.5">
                <button type="button" className={`btn-sm ${maskColor === 'black' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setMaskColor('black')}><Square size={14} fill="currentColor" /> Black Box</button>
                <button type="button" className={`btn-sm ${maskColor === 'white' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setMaskColor('white')}><Eraser size={14} /> White (Erase)</button>
              </div>
            </section>
            <section>
              <p className="label">Correct Text (Safe Overlay)</p>
              <p className="mb-2 text-xs text-ink-mute">Draw A Box Over Wrong Text. Old Text Is Covered And New Text Is Added To The New PDF. Original File Stays Safe.</p>
              <button type="button" className={`btn-sm ${textMode ? 'btn-primary' : 'btn-outline'}`} onClick={() => { setTextMode(!textMode); setTextBox(null); }}><Pencil size={14} /> {textMode ? 'Draw On Page Now' : 'Select Text Area'}</button>
              {textBox && (
                <div className="mt-2 space-y-2 rounded-xl bg-brand-50 p-2">
                  <input autoFocus className="input" value={textValue} onChange={(e) => setTextValue(e.target.value)} placeholder="Corrected text / name" />
                  <div className="flex gap-1.5">
                    <button type="button" className="btn-primary btn-sm" disabled={!textValue.trim()} onClick={() => { upd(sel, { textOverlays: [...cur.textOverlays, { ...textBox, text: textValue.trim(), background: '#fff', color: '#111827', bold: false }] }); setTextBox(null); setTextValue(''); }}>Add Correction</button>
                    <button type="button" className="btn-outline btn-sm" onClick={() => setTextBox(null)}>Cancel</button>
                  </div>
                </div>
              )}
              {cur.textOverlays?.length > 0 && <p className="mt-2 text-xs text-ink-mute">{cur.textOverlays.length} correction box{cur.textOverlays.length > 1 ? 'es' : ''} added. Click a box on the page to remove it.</p>}
            </section>
            <section>
              <label className="label">Colour Mode</label>
              <select className="input" value={o.bw} onChange={(e) => setO({ ...o, bw: e.target.value })}>
                <option value="off">Original Colour</option>
                <option value="gray">Black & White (Grey)</option>
                <option value="doc">B/W Document (Clean Text, Saves Toner)</option>
              </select>
              <label className="mt-3 flex items-center gap-2"><input type="checkbox" checked={o.autoFix} onChange={(e) => setO({ ...o, autoFix: e.target.checked })} /> Auto Fix Dark / Dull Photo</label>
              <label className="label mt-3">Brightness {o.brightness > 0 ? `+${o.brightness}` : o.brightness}</label>
              <input type="range" min={-80} max={80} value={o.brightness} onChange={(e) => setO({ ...o, brightness: Number(e.target.value) })} className="w-full" />
              <label className="label mt-2">Contrast {o.contrast > 0 ? `+${o.contrast}` : o.contrast}</label>
              <input type="range" min={-80} max={80} value={o.contrast} onChange={(e) => setO({ ...o, contrast: Number(e.target.value) })} className="w-full" />
              {(o.bw !== 'off' || o.brightness || o.contrast || o.autoFix) && <p className="mt-2 text-xs text-ink-mute">Colour Changes Print The Pages As High Quality Images (220 DPI).</p>}
            </section>
            {src.encrypted && <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800">Password PDF Unlocked. The Printed Copy Has No Password.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Big preview of one page with mask drawing */
function PageCanvas({ src, page, filters, maskColor, onMasks, textMode, onTextBox, onRemoveText }) {
  const [url, setUrl] = useState(null);
  const [drag, setDrag] = useState(null);
  const box = useRef(null);
  const filterKey = `${filters.bw}|${filters.brightness}|${filters.contrast}|${filters.autoFix}`;
  useEffect(() => {
    let alive = true;
    setUrl(null);
    (async () => {
      const c0 = await renderPage(src, page.index, 110);
      const c1 = rotateCanvas(c0 === src.image ? copy(c0) : c0, page.rotate);
      const c = applyFilters(c1 === src.image ? copy(c1) : c1, filters);
      if (alive) setUrl(c.toDataURL('image/jpeg', 0.85));
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, page.index, page.rotate, filterKey]);

  const pt = (e) => {
    const r = box.current.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const down = (e) => { if (e.target !== box.current && e.target.tagName !== 'IMG') return; e.preventDefault(); const p = pt(e); setDrag({ a: p, b: p }); box.current.setPointerCapture(e.pointerId); };
  const moveP = (e) => { if (drag) setDrag({ ...drag, b: pt(e) }); };
  const up = () => {
    if (!drag) return;
    const x = Math.min(drag.a.x, drag.b.x); const y = Math.min(drag.a.y, drag.b.y);
    const w = Math.abs(drag.a.x - drag.b.x); const h = Math.abs(drag.a.y - drag.b.y);
    setDrag(null);
    if (w > 0.005 && h > 0.005) {
      if (textMode) onTextBox({ x, y, w, h });
      else onMasks([...page.masks, { x, y, w, h, color: maskColor }]);
    }
  };
  const rect = (m) => ({ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%` });
  const live = drag && { x: Math.min(drag.a.x, drag.b.x), y: Math.min(drag.a.y, drag.b.y), w: Math.abs(drag.a.x - drag.b.x), h: Math.abs(drag.a.y - drag.b.y) };

  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-auto p-4">
      {!url ? <Spinner /> : (
        <div ref={box} className={`relative touch-none select-none shadow-lift ${textMode ? 'cursor-cell' : 'cursor-crosshair'}`} onPointerDown={down} onPointerMove={moveP} onPointerUp={up}>
          <img src={url} alt="" draggable={false} className="block max-h-[calc(100vh-170px)] max-w-full" />
          {page.masks.map((m, i) => (
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
            <div key={i} title="Click To Remove" onClick={() => onMasks(page.masks.filter((_, j) => j !== i))}
              className={`absolute cursor-pointer ${m.color === 'white' ? 'bg-white ring-1 ring-slate-300' : 'bg-black'}`} style={rect(m)} />
          ))}
          {(page.textOverlays || []).map((t, i) => (
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
            <div key={`text-${i}`} title="Click To Remove" onClick={() => onRemoveText(i)} className="absolute cursor-pointer bg-white/95 text-[10px] font-semibold text-slate-800 ring-2 ring-brand-500" style={rect(t)}>
              <span className="px-1">{t.text}</span>
            </div>
          ))}
          {live && <div className={`absolute ${maskColor === 'white' ? 'bg-white/80 ring-1 ring-brand-400' : 'bg-black/70'}`} style={rect(live)} />}
        </div>
      )}
    </div>
  );
}

function copy(c) {
  const n = document.createElement('canvas');
  n.width = c.width; n.height = c.height;
  n.getContext('2d').drawImage(c, 0, 0);
  return n;
}
