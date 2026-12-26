import { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { ArrowLeft, ArrowRight, Download, Eye, Printer, RotateCcw, X } from 'lucide-react';
import { buildIdCardLayoutPdf, prepareIdCardPhotos } from '../lib/idcard';
import { fetchJobFile } from '../lib/print';
import Spinner from './Spinner';

function createLayout(photos, perPage) {
  const columns = perPage === 1 ? 1 : 2;
  const rows = Math.ceil(perPage / columns);
  const margin = 0.05;
  const gap = 0.025;
  const width = (1 - 2 * margin - (columns - 1) * gap) / columns;
  const height = (1 - 2 * margin - (rows - 1) * gap) / rows;
  return photos.map((photo, index) => {
    const position = index % perPage;
    return {
      photoId: photo.id,
      pageIndex: Math.floor(index / perPage),
      x: margin + (position % columns) * (width + gap),
      y: margin + Math.floor(position / columns) * (height + gap),
      w: width,
      h: height,
    };
  });
}

export default function IdCardLayoutEditor({ job, files, onClose, onPrint }) {
  const [photos, setPhotos] = useState([]);
  const [placements, setPlacements] = useState([]);
  const [perPage, setPerPage] = useState(2);
  const [pageIndex, setPageIndex] = useState(0);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);
  const pointer = useRef(null);
  const fileKey = useMemo(() => files.map((file) => file._id).join('|'), [files]);
  const pageCount = Math.ceil(photos.length / perPage);
  const selectedPhoto = photos.find((photo) => photo.id === selectedId);
  const selectedPlacement = placements.find((item) => item.photoId === selectedId);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    (async () => {
      const sources = [];
      for (const file of files) {
        // eslint-disable-next-line no-await-in-loop
        sources.push({ file, blob: await fetchJobFile(job._id, file._id) });
      }
      const result = await prepareIdCardPhotos(sources, (retry) => Promise.resolve(window.prompt(
        retry ? 'Wrong PDF password. Try again:' : 'Enter the PDF password:',
      )));
      if (!active) return;
      setPhotos(result);
      setPlacements(createLayout(result, 2));
      setPerPage(2);
      setPageIndex(0);
      setSelectedId(result[0]?.id || null);
    })().catch((e) => {
      if (active) setError(e.message || 'Could Not Prepare Photos');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [job._id, fileKey, files]);

  useEffect(() => () => {
    if (preview?.url) URL.revokeObjectURL(preview.url);
  }, [preview]);

  const changePerPage = (value) => {
    const count = Number(value);
    setPerPage(count);
    setPlacements(createLayout(photos, count));
    setPageIndex(0);
  };
  const resetLayout = () => {
    setPlacements(createLayout(photos, perPage));
    setPageIndex(0);
  };
  const updatePlacement = (id, patch) => {
    setPlacements((current) => current.map((item) => (item.photoId === id ? { ...item, ...patch } : item)));
  };
  const startPointer = (event, item, mode) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const canvas = event.currentTarget.closest('[data-page-canvas]');
    const bounds = canvas.getBoundingClientRect();
    canvas.setPointerCapture(event.pointerId);
    pointer.current = {
      id: item.photoId,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      canvasWidth: bounds.width,
      canvasHeight: bounds.height,
      ...item,
    };
    setSelectedId(item.photoId);
  };
  const movePointer = (event) => {
    const start = pointer.current;
    if (!start) return;
    const dx = (event.clientX - start.startX) / start.canvasWidth;
    const dy = (event.clientY - start.startY) / start.canvasHeight;
    if (start.mode === 'move') {
      updatePlacement(start.id, {
        x: Math.max(0, Math.min(1 - start.w, start.x + dx)),
        y: Math.max(0, Math.min(1 - start.h, start.y + dy)),
      });
      return;
    }
    const photo = photos.find((entry) => entry.id === start.id);
    if (!photo) return;
    const heightPerWidth = (210 / 297) * (photo.height / photo.width);
    const maxWidth = Math.min(1 - start.x, (1 - start.y) / heightPerWidth);
    const width = Math.max(0.08, Math.min(maxWidth, start.w + dx + dy / heightPerWidth));
    updatePlacement(start.id, { w: width, h: width * heightPerWidth });
  };
  const stopPointer = () => { pointer.current = null; };

  const makePreview = async () => {
    setBusy(true);
    try {
      const blob = await buildIdCardLayoutPdf(photos, placements);
      setPreview({ blob, url: URL.createObjectURL(blob) });
    } catch (e) {
      toast.error(e.message || 'Could Not Create Preview');
    } finally {
      setBusy(false);
    }
  };
  const downloadPreview = () => {
    const a = document.createElement('a');
    a.href = preview.url;
    a.download = `Token-${job.token}-Photo-Layout.pdf`;
    a.click();
  };
  const printPreview = async () => {
    setBusy(true);
    try {
      await onPrint(preview.blob, files);
    } catch (e) {
      toast.error(e.message || 'Could Not Print Layout');
    } finally {
      setBusy(false);
    }
  };

  const visible = placements.filter((item) => item.pageIndex === pageIndex);
  return (
    <div className="fixed inset-0 z-[58] flex flex-col bg-slate-100" role="dialog" aria-modal="true" aria-label="Photo layout editor">
      {preview ? (
        <div className="fixed inset-0 z-[59] flex flex-col bg-slate-100">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-3">
            <button type="button" className="btn-outline btn-sm" onClick={() => setPreview(null)}><ArrowLeft size={14} /> Back To Layout</button>
            <p className="min-w-0 flex-1 truncate text-sm font-semibold">Photo Layout Preview · Token #{job.token}</p>
            <button type="button" className="btn-outline btn-sm" onClick={downloadPreview}><Download size={14} /> Download PDF</button>
            <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={printPreview}><Printer size={14} /> {busy ? 'Preparing…' : 'Print This PDF'}</button>
          </div>
          <iframe title="Photo layout print preview" src={preview.url} className="min-h-0 flex-1 bg-white" />
        </div>
      ) : (
        <>
          <header className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-3">
            <button type="button" className="btn-outline btn-sm" onClick={onClose}><X size={14} /> Close</button>
            <p className="min-w-0 flex-1 text-sm font-bold">Arrange Photos · Token #{job.token}</p>
            <label className="flex items-center gap-2 text-xs font-semibold">
              Photos Per Page
              <select className="input w-20 py-1.5" value={perPage} disabled={loading} onChange={(e) => changePerPage(e.target.value)}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <button type="button" className="btn-outline btn-sm" disabled={loading || busy} onClick={resetLayout}><RotateCcw size={14} /> Reset</button>
            <button type="button" className="btn-primary btn-sm" disabled={loading || busy || !photos.length} onClick={makePreview}><Eye size={14} /> {busy ? 'Preparing…' : 'Preview PDF'}</button>
          </header>
          {loading ? <Spinner full /> : error ? (
            <div className="grid flex-1 place-items-center p-6 text-center">
              <div><p className="font-semibold text-red-600">{error}</p><button type="button" className="btn-outline mt-4" onClick={onClose}>Close</button></div>
            </div>
          ) : (
            <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
              <section className="flex min-h-0 flex-1 flex-col items-center overflow-auto p-3 sm:p-5">
                <div className="mb-3 flex items-center gap-3">
                  <button type="button" className="btn-outline btn-sm" aria-label="Previous page" disabled={pageIndex === 0} onClick={() => setPageIndex((i) => i - 1)}><ArrowLeft size={14} /></button>
                  <span className="text-sm font-semibold">Page {pageIndex + 1} Of {pageCount}</span>
                  <button type="button" className="btn-outline btn-sm" aria-label="Next page" disabled={pageIndex + 1 >= pageCount} onClick={() => setPageIndex((i) => i + 1)}><ArrowRight size={14} /></button>
                </div>
                <div
                  data-page-canvas
                  className="relative mx-auto w-full max-w-[420px] touch-none overflow-hidden bg-white shadow-lift"
                  style={{ aspectRatio: '210 / 297' }}
                  onPointerMove={movePointer}
                  onPointerUp={stopPointer}
                  onPointerCancel={stopPointer}
                >
                  {visible.map((item) => {
                    const photo = photos.find((entry) => entry.id === item.photoId);
                    if (!photo) return null;
                    const active = selectedId === photo.id;
                    return (
                      <div
                        key={item.photoId}
                        className={`absolute cursor-move select-none ${active ? 'z-10 ring-2 ring-brand-500' : 'ring-1 ring-slate-300'}`}
                        style={{ left: `${item.x * 100}%`, top: `${item.y * 100}%`, width: `${item.w * 100}%`, height: `${item.h * 100}%` }}
                        onPointerDown={(e) => startPointer(e, item, 'move')}
                        onClick={() => setSelectedId(item.photoId)}
                        title={`${photo.name} · Drag to move`}
                      >
                        <img src={photo.previewUrl} alt={photo.name} draggable="false" className="pointer-events-none h-full w-full object-contain" />
                        <span className="pointer-events-none absolute left-1 top-1 max-w-[90%] truncate rounded bg-black/60 px-1.5 py-0.5 text-[9px] text-white">{photo.name}</span>
                        <button
                          type="button"
                          aria-label={`Resize ${photo.name}`}
                          title="Drag to resize"
                          className="absolute bottom-1 right-1 h-5 w-5 touch-none rounded-full border-2 border-white bg-brand-600 shadow"
                          onPointerDown={(e) => startPointer(e, item, 'resize')}
                        />
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2 text-center text-xs text-ink-mute">Drag a photo to move it. Drag the blue corner handle to resize. The preview PDF is what gets printed.</p>
              </section>
              <aside className="max-h-52 space-y-3 overflow-y-auto border-t border-slate-200 bg-white p-3 lg:max-h-none lg:w-72 lg:border-l lg:border-t-0 lg:p-4">
                <h3 className="text-sm font-bold">Photos ({photos.length})</h3>
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
                  {photos.map((photo) => {
                    const item = placements.find((placement) => placement.photoId === photo.id);
                    return (
                      <button
                        key={photo.id}
                        type="button"
                        onClick={() => { setSelectedId(photo.id); setPageIndex(item?.pageIndex || 0); }}
                        className={`flex min-w-0 items-center gap-2 rounded-lg border p-2 text-left ${selectedId === photo.id ? 'border-brand-500 bg-brand-50' : 'border-slate-200'}`}
                      >
                        <img src={photo.previewUrl} alt="" className="h-12 w-12 shrink-0 rounded object-contain" />
                        <span className="min-w-0"><span className="block truncate text-xs font-semibold">{photo.name}</span><span className="text-[10px] text-ink-mute">Page {(item?.pageIndex || 0) + 1}</span></span>
                      </button>
                    );
                  })}
                </div>
                {selectedPhoto && selectedPlacement && (
                  <div className="rounded-xl bg-slate-50 p-3">
                    <label className="flex items-center justify-between gap-2 text-xs font-semibold">
                      Photo Size
                      <span>{Math.round(selectedPlacement.w * 100)}%</span>
                    </label>
                    <input
                      type="range"
                      aria-label="Selected photo size"
                      min="8"
                      max="90"
                      value={Math.round(selectedPlacement.w * 100)}
                      onChange={(e) => {
                        const photo = selectedPhoto;
                        const heightPerWidth = (210 / 297) * (photo.height / photo.width);
                        const maxWidth = Math.min(1 - selectedPlacement.x, (1 - selectedPlacement.y) / heightPerWidth);
                        const width = Math.min(maxWidth, Number(e.target.value) / 100);
                        updatePlacement(photo.id, { w: width, h: width * heightPerWidth });
                      }}
                      className="mt-2 w-full"
                    />
                    <p className="mt-1 text-[10px] text-ink-mute">Keep the photo inside the page edges; drag it to position.</p>
                  </div>
                )}
              </aside>
            </main>
          )}
        </>
      )}
    </div>
  );
}
