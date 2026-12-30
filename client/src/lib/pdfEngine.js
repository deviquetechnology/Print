/**
 * PDF Studio engine: open (with password), page thumbnails, rotate / delete / reorder / page range,
 * N-up (2 or 4 pages per sheet), mask boxes (Aadhaar number, any private info), B/W document mode,
 * brightness / contrast for dark phone photos, and passport photo sheets.
 *
 * Output is always a new PDF Blob. Original customer file is never changed.
 *  - Vector path (sharp text): normal PDF, no colour filters -> pages copied with pdf-lib.
 *  - Raster path: password PDF, photos, or B/W / brightness on -> pages drawn at ~220 dpi.
 */
const MM = 72 / 25.4;
export const PAPER_PT = { A4: [210 * MM, 297 * MM], A3: [297 * MM, 420 * MM], A5: [148 * MM, 210 * MM], Letter: [612, 792], Legal: [612, 1008] };
const RASTER_DPI = 220;

let pdfjsPromise = null;
async function pdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const lib = await import('pdfjs-dist');
      const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
      lib.GlobalWorkerOptions.workerSrc = worker;
      return lib;
    })();
  }
  return pdfjsPromise;
}

export const isPdfFile = (f) => f.mimeType === 'application/pdf' || /\.pdf$/i.test(f.originalName);
export const isImageFile = (f) => /^image\//.test(f.mimeType || '') || /\.(jpe?g|png|webp|bmp|gif)$/i.test(f.originalName);
export const isWordFile = (f) => /\.(docx?|odt|rtf)$/i.test(f.originalName) || /msword|wordprocessingml|opendocument\.text/.test(f.mimeType || '');

/** Image blob -> canvas, phone rotation (EXIF) applied */
export async function imageCanvas(blob, maxSide = 3000) {
  let bmp;
  try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch { bmp = await createImageBitmap(blob); }
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

/**
 * Opens a customer file for the studio.
 * askPassword(retry:boolean) -> Promise<string|null>  (null = cancel)
 * Returns { kind: 'pdf'|'image', encrypted, pages: [{ w, h }], pdf?, bytes?, image? }
 */
export async function openSource(file, blob, askPassword) {
  if (isImageFile(file)) {
    const image = await imageCanvas(blob);
    return { kind: 'image', encrypted: false, image, pages: [{ w: image.width, h: image.height }] };
  }
  const lib = await pdfjs();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let password; let retry = false;
  for (;;) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const pdf = await lib.getDocument({ data: bytes.slice(), password, isEvalSupported: false }).promise;
      const pages = [];
      for (let i = 1; i <= pdf.numPages; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        const vp = (await pdf.getPage(i)).getViewport({ scale: 1 });
        pages.push({ w: vp.width, h: vp.height });
      }
      return { kind: 'pdf', encrypted: !!password || await isEncrypted(bytes), pdf, bytes, pages };
    } catch (e) {
      if (e?.name !== 'PasswordException') throw new Error('This PDF Could Not Be Opened. It May Be Damaged.');
      // eslint-disable-next-line no-await-in-loop
      password = await askPassword(retry);
      if (password === null || password === undefined) throw new Error('Password Needed To Open This PDF');
      retry = true;
    }
  }
}

async function isEncrypted(bytes) {
  try {
    const { PDFDocument } = await import('pdf-lib');
    return (await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })).isEncrypted;
  } catch { return true; }
}

/** Page (0-based) as a canvas at dpi, before user rotation */
export async function renderPage(src, index, dpi = 72) {
  if (src.kind === 'image') {
    if (dpi >= 150) { const n = document.createElement('canvas'); n.width = src.image.width; n.height = src.image.height; n.getContext('2d').drawImage(src.image, 0, 0); return n; }
    const k = Math.min(1, (dpi * 8) / Math.max(src.image.width, src.image.height));
    const c = document.createElement('canvas');
    c.width = Math.round(src.image.width * k); c.height = Math.round(src.image.height * k);
    c.getContext('2d').drawImage(src.image, 0, 0, c.width, c.height);
    return c;
  }
  const page = await src.pdf.getPage(index + 1);
  const vp = page.getViewport({ scale: dpi / 72 });
  const c = document.createElement('canvas');
  c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return c;
}

/** Rotates a canvas clockwise by 0 / 90 / 180 / 270 */
export function rotateCanvas(c, deg) {
  const r = ((deg % 360) + 360) % 360;
  if (!r) return c;
  const out = document.createElement('canvas');
  out.width = r === 180 ? c.width : c.height; out.height = r === 180 ? c.height : c.width;
  const ctx = out.getContext('2d');
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((r * Math.PI) / 180);
  ctx.drawImage(c, -c.width / 2, -c.height / 2);
  return out;
}

/** B/W document mode + brightness / contrast. bw: 'off' | 'gray' | 'doc' (clean black text on white) */
export function applyFilters(c, { bw = 'off', brightness = 0, contrast = 0, autoFix = false } = {}) {
  if (bw === 'off' && !brightness && !contrast && !autoFix) return c;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  let lo = 0; let hi = 255;
  if (autoFix) {
    // stretch levels: darkest 1% -> black, brightest 1% -> white (fixes dark / grey phone photos)
    const hist = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 16) hist[(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0] += 1;
    const total = d.length / 16; let acc = 0;
    for (lo = 0; lo < 255 && (acc += hist[lo]) < total * 0.01; lo += 1);
    acc = 0;
    for (hi = 255; hi > 0 && (acc += hist[hi]) < total * 0.01; hi -= 1);
    if (hi - lo < 30) { lo = 0; hi = 255; }
  }
  const cf = (259 * (contrast + 255)) / (255 * (259 - contrast));
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v += 1) {
    let x = ((v - lo) * 255) / (hi - lo);
    x = cf * (x - 128) + 128 + brightness;
    lut[v] = x;
  }
  for (let i = 0; i < d.length; i += 4) {
    if (bw === 'off') { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; continue; }
    let g = lut[(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0];
    if (bw === 'doc') g = g > 165 ? 255 : g < 95 ? 0 : (g - 95) * 3.64; // whiter paper, darker text, saves toner
    d[i] = g; d[i + 1] = g; d[i + 2] = g;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Covers a selected area and prints replacement text into it on the new PDF. */
function drawTextOverlays(c, overlays = []) {
  if (!overlays.length) return c;
  const ctx = c.getContext('2d');
  overlays.forEach((t) => {
    const x = t.x * c.width; const y = t.y * c.height;
    const w = t.w * c.width; const h = t.h * c.height;
    ctx.fillStyle = t.background || '#fff';
    ctx.fillRect(x, y, w, h);
    const size = Math.max(8, Math.min(h * 0.72, Number(t.fontSize) || h * 0.55));
    ctx.fillStyle = t.color || '#111827';
    ctx.font = `${t.bold ? '700 ' : ''}${size}px Arial, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.fillText(String(t.text || ''), x + Math.max(3, size * 0.12), y + h / 2, Math.max(1, w - size * 0.24));
  });
  return c;
}

const toJpeg = (c, q = 0.9) => new Promise((res) => c.toBlob((b) => b.arrayBuffer().then((a) => res(new Uint8Array(a))), 'image/jpeg', q));

/** "2-5, 7, 10-" -> Set of 0-based indexes (null = all) */
export function parseRange(text, count) {
  const t = String(text || '').trim();
  if (!t) return null;
  const set = new Set();
  t.split(/[,\s]+/).filter(Boolean).forEach((part) => {
    const m = part.match(/^(\d*)\s*-\s*(\d*)$/);
    if (m) {
      const a = m[1] ? Number(m[1]) : 1; const b = m[2] ? Number(m[2]) : count;
      for (let i = Math.max(1, a); i <= Math.min(count, b); i += 1) set.add(i - 1);
    } else if (/^\d+$/.test(part) && Number(part) >= 1 && Number(part) <= count) set.add(Number(part) - 1);
  });
  return set;
}

/** Where a page goes on the sheet for N-up */
function slots(nup, W, H, margin) {
  if (nup === 2) {
    const gap = 6 * MM; const w = (W - 2 * margin - gap) / 2;
    return [0, 1].map((i) => ({ x: margin + i * (w + gap), y: margin, w, h: H - 2 * margin }));
  }
  if (nup === 4) {
    const gap = 5 * MM; const w = (W - 2 * margin - gap) / 2; const h = (H - 2 * margin - gap) / 2;
    return [0, 1, 2, 3].map((i) => ({ x: margin + (i % 2) * (w + gap), y: H - margin - h - Math.floor(i / 2) * (h + gap), w, h }));
  }
  return [{ x: margin, y: margin, w: W - 2 * margin, h: H - 2 * margin }];
}

/** Places a w x h item (already in final direction) inside a box -> { x, y, w, h } */
const fit = (iw, ih, box) => {
  const k = Math.min(box.w / iw, box.h / ih);
  const w = iw * k; const h = ih * k;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
};

/**
 * Builds the final PDF.
 * pages: [{ index, rotate (cw deg), masks, textOverlays: [{ x, y, w, h, text }] in 0..1 of the rotated page, top-left origin }]
 * opts: { paper, nup: 1|2|4, margin: mm, bw, brightness, contrast, autoFix }
 */
export async function buildEditedPdf(src, pages, opts = {}) {
  const { PDFDocument, rgb, degrees } = await import('pdf-lib');
  const nup = opts.nup || 1;
  const filters = (opts.bw && opts.bw !== 'off') || opts.brightness || opts.contrast || opts.autoFix;
  const hasTextOverlays = pages.some((p) => (p.textOverlays || []).some((t) => String(t.text || '').trim()));
  let raster = src.kind === 'image' || src.encrypted || filters || hasTextOverlays;
  const out = await PDFDocument.create();
  let srcDoc = null;
  if (!raster) {
    srcDoc = await PDFDocument.load(src.bytes, { ignoreEncryption: true, updateMetadata: false });
    // pages with their own built-in rotation are drawn as images so the direction always matches the preview
    if (srcDoc.getPages().some((pg) => (pg.getRotation().angle || 0) % 360)) raster = true;
  }
  const [pw, ph] = PAPER_PT[opts.paper] || PAPER_PT.A4;
  const margin = (opts.margin ?? (nup === 1 ? 5 : 6)) * MM;

  let sheet = null; let slotList = []; let slotIdx = 0;
  for (const p of pages) {
    const r = ((p.rotate % 360) + 360) % 360;
    const base = src.pages[p.index];
    const fw = r % 180 ? base.h : base.w; const fh = r % 180 ? base.w : base.h; // final (rotated) size
    if (!sheet || slotIdx >= slotList.length) {
      // Keep Original follows the source page before user rotation; Auto follows its rotated direction.
      const autoLandscape = nup === 2 || (nup === 1 && fw > fh);
      const originalLandscape = nup === 2 || (nup === 1 && base.w > base.h);
      const land = opts.paperOrientation === 'landscape'
        || (opts.paperOrientation === 'auto' ? autoLandscape
          : opts.paperOrientation === 'portrait' ? false : originalLandscape);
      const [W, H] = land ? [ph, pw] : [pw, ph];
      sheet = out.addPage([W, H]); slotList = slots(nup, W, H, margin); slotIdx = 0;
    }
    const box = fit(fw, fh, slotList[slotIdx]); slotIdx += 1;
    if (raster) {
      // eslint-disable-next-line no-await-in-loop
      let c = rotateCanvas(await renderPage(src, p.index, RASTER_DPI), r);
      if (filters) c = applyFilters(c, opts);
      c = drawTextOverlays(c, p.textOverlays);
      // eslint-disable-next-line no-await-in-loop
      const img = await out.embedJpg(await toJpeg(c));
      sheet.drawImage(img, box);
    } else {
      // eslint-disable-next-line no-await-in-loop
      const [emb] = await out.embedPdf(srcDoc, [p.index]);
      // pdf-lib rotates counter-clockwise around the anchor; work out the anchor that lands it in the box
      const k = box.w / fw;
      const dw = base.w * k; const dh = base.h * k;
      const anchor = {
        0: { x: box.x, y: box.y },
        90: { x: box.x, y: box.y + box.h }, // cw 90 = pdf-lib -90
        180: { x: box.x + box.w, y: box.y + box.h },
        270: { x: box.x + box.w, y: box.y },
      }[r];
      sheet.drawPage(emb, { ...anchor, width: dw, height: dh, rotate: degrees(-r) });
    }
    (p.masks || []).forEach((m) => {
      sheet.drawRectangle({
        x: box.x + m.x * box.w, y: box.y + (1 - m.y - m.h) * box.h, width: m.w * box.w, height: m.h * box.h,
        color: m.color === 'white' ? rgb(1, 1, 1) : rgb(0, 0, 0),
      });
    });
  }
  if (!out.getPageCount()) throw new Error('No Pages Selected');
  return new Blob([await out.save()], { type: 'application/pdf' });
}

/**
 * Passport photo sheet: one photo -> 8 / 16 / 24 photos on A4, 35 x 45 mm, cut lines.
 * crop: center-cropped to 35:45. Optional white border, brightness / auto fix.
 */
export async function buildPassportSheet(blob, { count = 8, size = [35, 45], border = true, autoFix = true, rotate = 0 } = {}) {
  const { PDFDocument, rgb } = await import('pdf-lib');
  let c = rotateCanvas(await imageCanvas(blob, 2000), rotate);
  const [sw, sh] = size;
  // centre crop to the photo shape
  const want = sw / sh; const have = c.width / c.height;
  const cw = have > want ? c.height * want : c.width; const ch = have > want ? c.height : c.width / want;
  const crop = document.createElement('canvas');
  crop.width = Math.round(cw); crop.height = Math.round(ch);
  crop.getContext('2d').drawImage(c, (c.width - cw) / 2, Math.max(0, (c.height - ch) / 3), cw, ch, 0, 0, crop.width, crop.height);
  c = autoFix ? applyFilters(crop, { autoFix: true }) : crop;
  const out = await PDFDocument.create();
  const img = await out.embedJpg(await toJpeg(c, 0.95));
  const [W, H] = PAPER_PT.A4;
  const gap = 3 * MM; const w = sw * MM; const h = sh * MM;
  const maxCols = Math.floor((W - 16 * MM + gap) / (w + gap));
  const cols = Math.min(maxCols, count <= 4 ? 4 : count > 16 ? 5 : 4, count);
  const rows = Math.ceil(count / cols);
  const x0 = (W - (cols * w + (cols - 1) * gap)) / 2; const y0 = H - 12 * MM;
  if (12 * MM + rows * (h + gap) > H) throw new Error('Too Many Photos For One Page');
  const page = out.addPage([W, H]);
  for (let i = 0; i < count; i += 1) {
    const x = x0 + (i % cols) * (w + gap); const y = y0 - h - Math.floor(i / cols) * (h + gap);
    const b = border ? 1.2 * MM : 0;
    page.drawImage(img, { x: x + b, y: y + b, width: w - 2 * b, height: h - 2 * b });
    page.drawRectangle({ x, y, width: w, height: h, borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 0.4, borderDashArray: [2, 2] });
  }
  return new Blob([await out.save()], { type: 'application/pdf' });
}
