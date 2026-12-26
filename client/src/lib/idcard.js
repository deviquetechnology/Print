import { openSource, renderPage, rotateCanvas } from './pdfEngine';

/**
 * ID Card Print (Aadhaar / PAN / Voter ID / DL / any 2-sided card).
 *
 * Customers usually send the card as:
 *   - one PDF with 2 pages (page 1 = front, page 2 = back), or
 *   - two photos (front.jpg + back.jpg), or
 *   - one photo / one page with only one side.
 * The shop needs FRONT + BACK on ONE sheet. This builds that sheet as a PDF.
 *
 * Modes:
 *   'card' -> real card size (85.6 x 54 mm), front above back, dotted cut line. For cutting + lamination.
 *   'half' -> each side fills half of the A4 page. For full-page scans / bigger, clearer copies.
 *   Custom photo layout -> all image/PDF pages arranged on A4 with editable placement and size.
 *
 * Photos: phone rotation (EXIF) is fixed, white / plain borders around the card are trimmed,
 * and a portrait photo is turned to landscape so it fills the card box.
 */

const MM = 72 / 25.4;
const A4 = [210 * MM, 297 * MM];
const CARD = [85.6 * MM, 54 * MM];

const isPdf = (f) => f.mimeType === 'application/pdf' || /\.pdf$/i.test(f.originalName);
const isImage = (f) => /^image\//.test(f.mimeType || '') || /\.(jpe?g|png|webp|heic|bmp|gif)$/i.test(f.originalName);

/** Files in a job that can be used as card sides, in upload order */
export const idCardFiles = (job) => (job.files || []).filter((f) => isPdf(f) || isImage(f));

/** True when the card-size option will come out too small (full A4 page scans inside a PDF) */
export const pdfIsFullPage = (job) => idCardFiles(job).some((f) => isPdf(f));

/** True when the job looks like a card job: 2 photos, or 1 PDF with 2 pages, or 1 photo */
export function looksLikeIdCard(job) {
  const files = idCardFiles(job);
  if (!files.length || files.length !== job.files.length) return false;
  const imgs = files.filter(isImage).length;
  if (files.length === 2 && imgs === 2) return true;
  if (files.length === 1 && isPdf(files[0]) && (files[0].pages || 0) <= 2) return true;
  if (files.length === 1 && imgs === 1) return true;
  return /aadha?a?r|adhar|pan\s?card|voter|licen[cs]e|\bid\b/i.test(files.map((f) => f.originalName).join(' '));
}

/** Image blob -> canvas with EXIF rotation applied and plain borders trimmed */
async function imageToCanvas(blob) {
  let bmp;
  try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch { bmp = await createImageBitmap(blob); }
  // limit size: enough for 300 dpi on a card, keeps the PDF small and fast
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k); const h = Math.round(bmp.height * k);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  return trimBorders(c);
}

/** Cuts away a plain border (white paper, table, scan bed) around the card */
function trimBorders(c) {
  const { width: w, height: h } = c;
  const d = c.getContext('2d').getImageData(0, 0, w, h).data;
  const px = (x, y) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
  const bg = px(2, 2); // corner colour = background
  const diff = (p) => Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]);
  const step = Math.max(1, Math.round(Math.max(w, h) / 600));
  const rowHas = (y) => { let n = 0; for (let x = 0; x < w; x += step) if (diff(px(x, y)) > 60) n += 1; return n > (w / step) * 0.02; };
  const colHas = (x) => { let n = 0; for (let y = 0; y < h; y += step) if (diff(px(x, y)) > 60) n += 1; return n > (h / step) * 0.02; };
  let top = 0; let bottom = h - 1; let left = 0; let right = w - 1;
  while (top < bottom && !rowHas(top)) top += step;
  while (bottom > top && !rowHas(bottom)) bottom -= step;
  while (left < right && !colHas(left)) left += step;
  while (right > left && !colHas(right)) right -= step;
  const cw = right - left; const ch = bottom - top;
  // only trim when a real border was found and the rest still looks like a card / page
  if (cw < w * 0.3 || ch < h * 0.3 || (cw > w * 0.97 && ch > h * 0.97)) return c;
  const pad = Math.round(Math.max(cw, ch) * 0.01);
  const x0 = Math.max(0, left - pad); const y0 = Math.max(0, top - pad);
  const out = document.createElement('canvas');
  out.width = Math.min(w, right + pad) - x0; out.height = Math.min(h, bottom + pad) - y0;
  out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

const canvasJpeg = (c) => new Promise((res) => c.toBlob((b) => b.arrayBuffer().then((a) => res(new Uint8Array(a))), 'image/jpeg', 0.92));

/** Rasterizes all photos and PDF pages for the interactive multi-page layout editor. */
export async function prepareIdCardPhotos(sources, askPassword) {
  const photos = [];
  for (const { file, blob } of sources) {
    let pages;
    if (isPdf(file)) {
      // eslint-disable-next-line no-await-in-loop
      const src = await openSource(file, blob, askPassword);
      if (photos.length + src.pages.length > 30) throw new Error('Photo Layout Supports Up To 30 Photos Or PDF Pages.');
      pages = src.pages.map((_, index) => ({ index, src }));
    } else {
      // eslint-disable-next-line no-await-in-loop
      const canvas = await imageToCanvas(blob);
      pages = [{ index: 0, canvas }];
    }

    for (const page of pages) {
      if (photos.length >= 30) throw new Error('Photo Layout Supports Up To 30 Photos Or PDF Pages.');
      let canvas = page.canvas;
      if (!canvas) {
        // eslint-disable-next-line no-await-in-loop
        canvas = await renderPage(page.src, page.index, 220);
      }
      // eslint-disable-next-line no-await-in-loop
      const data = await canvasJpeg(canvas);
      photos.push({
        id: `${file._id}-${page.index}`,
        fileId: file._id,
        name: isPdf(file) ? `${file.originalName} · Page ${page.index + 1}` : file.originalName,
        width: canvas.width,
        height: canvas.height,
        bytes: data,
        previewUrl: canvas.toDataURL('image/jpeg', 0.85),
      });
    }
  }
  return photos;
}

/** Builds the exact A4 arrangement edited in the photo layout UI. */
export async function buildIdCardLayoutPdf(photos, placements) {
  const { PDFDocument } = await import('pdf-lib');
  const out = await PDFDocument.create();
  const pageWidth = A4[0];
  const pageHeight = A4[1];
  const refs = new Map();
  const pageCount = Math.max(0, ...placements.map((item) => item.pageIndex + 1));

  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const page = out.addPage([pageWidth, pageHeight]);
    for (const item of placements.filter((placement) => placement.pageIndex === pageIndex)) {
      const photo = photos.find((entry) => entry.id === item.photoId);
      if (!photo) continue;
      const rotation = ((item.rotation || 0) % 360 + 360) % 360;
      const refKey = `${photo.id}-${rotation}`;
      let image = refs.get(refKey);
      if (!image) {
        let data = photo.bytes;
        if (rotation) {
          const bitmap = await createImageBitmap(new Blob([photo.bytes], { type: 'image/jpeg' }));
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          canvas.getContext('2d').drawImage(bitmap, 0, 0);
          data = await canvasJpeg(rotateCanvas(canvas, rotation));
        }
        // eslint-disable-next-line no-await-in-loop
        image = await out.embedJpg(data);
        refs.set(refKey, image);
      }
      const box = { x: item.x * pageWidth, y: (1 - item.y - item.h) * pageHeight, w: item.w * pageWidth, h: item.h * pageHeight };
      const scale = Math.min(box.w / image.width, box.h / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      page.drawImage(image, {
        x: box.x + (box.w - width) / 2,
        y: box.y + (box.h - height) / 2,
        width,
        height,
      });
    }
  }
  return new Blob([await out.save()], { type: 'application/pdf' });
}

/** Draw one side (embedded image or page) inside a box, turned to match the box shape */
function drawSide(page, side, box, cutLine, rgb) {
  const boxLandscape = box.w >= box.h;
  const srcLandscape = side.width >= side.height;
  // only photos are turned; a PDF page (often a full A4 scan) keeps its direction so text is never sideways
  const rotate = side.kind === 'image' && boxLandscape !== srcLandscape;
  const sw = rotate ? side.height : side.width;
  const sh = rotate ? side.width : side.height;
  const k = Math.min(box.w / sw, box.h / sh);
  const w = sw * k; const h = sh * k;
  const x = box.x + (box.w - w) / 2; const y = box.y + (box.h - h) / 2;
  // pdf-lib rotates around the bottom-left corner -> shift by the drawn width
  const opts = rotate
    ? { x: x + w, y, width: side.width * k, height: side.height * k, rotate: { type: 'degrees', angle: 90 } }
    : { x, y, width: w, height: h };
  if (side.kind === 'image') page.drawImage(side.ref, opts);
  else page.drawPage(side.ref, opts);
  if (cutLine) {
    page.drawRectangle({ x: x - 2, y: y - 2, width: w + 4, height: h + 4, borderColor: rgb(0.55, 0.55, 0.55), borderWidth: 0.5, borderDashArray: [3, 3] });
  }
}

/**
 * Builds the front + back sheet.
 * @param sources [{ file, blob }] in upload order
 * @param opts { mode: 'card' | 'half', copiesPerSheet: 1 | 2 | 4 (card mode only) }
 * @returns Blob (application/pdf)
 */
export async function buildIdCardPdf(sources, { mode = 'card', copiesPerSheet = 1 } = {}) {
  const { PDFDocument, rgb } = await import('pdf-lib');
  const out = await PDFDocument.create();
  const sides = [];
  for (const { file, blob } of sources) {
    if (sides.length >= 2) break;
    if (isPdf(file)) {
      // eslint-disable-next-line no-await-in-loop
      const src = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()), { ignoreEncryption: true });
      const idx = src.getPageIndices().slice(0, 2 - sides.length);
      // eslint-disable-next-line no-await-in-loop
      const pages = await out.embedPdf(src, idx);
      pages.forEach((p) => sides.push({ kind: 'page', ref: p, width: p.width, height: p.height }));
    } else {
      // eslint-disable-next-line no-await-in-loop
      const c = await imageToCanvas(blob);
      // eslint-disable-next-line no-await-in-loop
      const img = await out.embedJpg(await canvasJpeg(c));
      sides.push({ kind: 'image', ref: img, width: img.width, height: img.height });
    }
  }
  if (!sides.length) throw new Error('No Photo Or PDF Found For ID Card Print');

  const [W, H] = A4;
  const page = out.addPage([W, H]);
  if (mode === 'half') {
    const m = 12 * MM; const gap = 8 * MM;
    const bh = (H - 2 * m - gap) / 2;
    sides.forEach((s, i) => drawSide(page, s, { x: m, y: H - m - bh - i * (bh + gap), w: W - 2 * m, h: bh }, false, rgb));
  } else {
    // card size: front + back as a pair; 1, 2 or 4 pairs per sheet (one sheet = that many people/copies)
    const [cw, ch] = CARD;
    const gap = 6 * MM; const top = 15 * MM;
    const cols = copiesPerSheet >= 2 ? 2 : 1;
    const rows = copiesPerSheet >= 4 ? 2 : 1;
    const pairH = ch * 2 + gap;
    const colGap = 12 * MM;
    const totalW = cols * cw + (cols - 1) * colGap;
    for (let r = 0; r < rows; r += 1) {
      for (let col = 0; col < cols; col += 1) {
        const x = (W - totalW) / 2 + col * (cw + colGap);
        const yTop = H - top - r * (pairH + 18 * MM);
        sides.forEach((s, i) => drawSide(page, s, { x, y: yTop - ch - i * (ch + gap), w: cw, h: ch }, true, rgb));
      }
    }
  }
  return new Blob([await out.save()], { type: 'application/pdf' });
}
