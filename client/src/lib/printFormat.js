/**
 * Print formatting: font size, line height, margins, scale and orientation.
 *
 * What applies to which file type:
 *  - Images (JPG / PNG / WEBP): margins, scale (fit / 100% / custom), orientation (auto = by image shape), paper size.
 *  - Text (.txt):               font size, line height, margins, scale (custom % zooms the text), orientation, paper size.
 *  - PDF:                       margins, scale, orientation, paper size. With default settings and a PDF that already
 *                               matches the paper size, the PDF prints untouched. Otherwise every page is re-laid on the
 *                               chosen paper with pdf-lib (font size / line height cannot change inside a PDF).
 *  - Word (.doc / .docx):       printed by MS Word with the document's own formatting (download and open in Word).
 */
export const PRINT_DEFAULTS = { fontSize: 12, lineHeight: 1.5, margin: 'normal', scale: 'fit', customScale: 100, orientation: 'auto' };
export const MARGINS_MM = { none: 0, narrow: 6.35, normal: 12.7, wide: 25.4 };
export const MARGIN_LABELS = { none: 'None', narrow: 'Narrow (6 mm)', normal: 'Normal (12.7 mm)', wide: 'Wide (25 mm)' };
export const PAPER_MM = { A4: [210, 297], A3: [297, 420], A5: [148, 210], Letter: [215.9, 279.4], Legal: [215.9, 355.6] };
const MM_TO_PT = 72 / 25.4;

export const isDefaultPrint = (s) => s.scale === 'fit' && s.orientation === 'auto' && s.margin === 'normal';

export const printSummary = (s) => [
  `${s.fontSize}pt`,
  `Line ${s.lineHeight}`,
  `${(MARGIN_LABELS[s.margin] || '').split(' ')[0]} Margins`,
  s.scale === 'fit' ? 'Fit To Page' : s.scale === 'actual' ? '100%' : `${s.customScale}%`,
  s.orientation === 'auto' ? 'Auto Orientation' : s.orientation === 'landscape' ? 'Landscape' : 'Portrait',
].join(' · ');

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function pageBox(paperSize, orientation, margin) {
  let [w, h] = PAPER_MM[paperSize] || PAPER_MM.A4;
  if (orientation === 'landscape') [w, h] = [h, w];
  const m = MARGINS_MM[margin] ?? MARGINS_MM.normal;
  return { w, h, m, cw: w - 2 * m, ch: h - 2 * m };
}

// @page drives the real print; the @media screen part makes the on-screen preview look like the page
const pageCss = (paperSize, orientation, m, b, fixedPage = false) =>
  `@page{size:${paperSize} ${orientation === 'landscape' ? 'landscape' : 'portrait'};margin:${m}mm}html,body{margin:0;padding:0;background:#fff}`
  + (b ? `@media screen{html{background:#eef2f9}body{box-sizing:border-box;width:min(${b.w}mm,calc(100vw - 32px));margin:16px auto;padding:${m}mm;box-shadow:0 4px 24px rgba(15,27,61,.12);${fixedPage ? `aspect-ratio:${b.w}/${b.h};overflow:hidden` : `min-height:${b.h}mm`}}}` : '');

/** HTML page that prints one image with the settings. natural = { width, height } in px */
export function imagePrintHtml(src, s, paperSize, natural = { width: 0, height: 0 }) {
  const orientation = s.orientation === 'auto' ? (natural.width > natural.height ? 'landscape' : 'portrait') : s.orientation;
  const b = pageBox(paperSize, orientation, s.margin);
  let size;
  if (s.scale === 'fit' || !natural.width) size = `width:${b.cw}mm;height:${b.ch - 1}mm;object-fit:contain`;
  else {
    const pct = s.scale === 'actual' ? 100 : s.customScale;
    size = `width:${(natural.width * pct) / 100}px;height:auto`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><title>Print</title><style>${pageCss(paperSize, orientation, b.m, b, true)}
body{display:flex;align-items:flex-start;justify-content:center}img{display:block;${size}}${s.scale === 'fit' || !natural.width ? '@media screen{img{width:100%;height:100%}}' : ''}</style></head><body><img src="${esc(src)}" alt=""></body></html>`;
}

/** HTML page that prints plain text with font size / line height */
export function textPrintHtml(text, s, paperSize) {
  const orientation = s.orientation === 'landscape' ? 'landscape' : 'portrait';
  const b = pageBox(paperSize, orientation, s.margin);
  const zoom = s.scale === 'custom' ? s.customScale / 100 : 1;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Print</title><style>${pageCss(paperSize, orientation, b.m, b)}
pre{margin:0;white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere;font-family:Arial,'Segoe UI',sans-serif;font-size:${s.fontSize * zoom}pt;line-height:${s.lineHeight};color:#000}</style></head><body><pre>${esc(text)}</pre></body></html>`;
}

/**
 * Applies page selection and print layout to a PDF. If a requested page range cannot be
 * applied, it fails instead of silently printing the entire original document.
 */
function pageIndicesForRange(pageRange, pageCount) {
  const range = String(pageRange || '').trim();
  if (!range) return Array.from({ length: pageCount }, (_, i) => i);

  const selected = new Set();
  range.split(',').forEach((part) => {
    const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) return;
    const first = Number(match[1]);
    const last = Number(match[2] || first);
    for (let page = Math.max(1, Math.min(first, last)); page <= Math.min(pageCount, Math.max(first, last)); page += 1) {
      selected.add(page - 1);
    }
  });
  return Array.from({ length: pageCount }, (_, i) => i).filter((i) => selected.has(i));
}

export async function relayoutPdf(bytes, s, paperSize, pageRange = '') {
  const hasRange = !!String(pageRange || '').trim();
  try {
    const { PDFDocument } = await import('pdf-lib');
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const pages = src.getPages();
    const indices = pageIndicesForRange(pageRange, pages.length);
    if (hasRange && !indices.length) throw new Error('Page Range Does Not Match Any Pages');
    const selectionChanged = indices.length !== pages.length;
    const hasRotatedPages = pages.some((p) => (p.getRotation().angle || 0) % 360 !== 0);
    if (!pages.length) return { bytes, changed: false };
    if (hasRotatedPages) {
      if (!selectionChanged) return { bytes, changed: false };
      const selectedPdf = await PDFDocument.create();
      (await selectedPdf.copyPages(src, indices)).forEach((page) => selectedPdf.addPage(page));
      return { bytes: await selectedPdf.save(), changed: true };
    }
    const [pw, ph] = (PAPER_MM[paperSize] || PAPER_MM.A4).map((v) => v * MM_TO_PT);
    const sameSize = indices.every((i) => {
      const p = pages[i];
      const { width, height } = p.getSize();
      const [a, b] = width > height ? [ph, pw] : [pw, ph];
      return Math.abs(width - a) / a < 0.03 && Math.abs(height - b) / b < 0.03;
    });
    if (isDefaultPrint(s) && sameSize) {
      if (!selectionChanged) return { bytes, changed: false };
      const selectedPdf = await PDFDocument.create();
      (await selectedPdf.copyPages(src, indices)).forEach((page) => selectedPdf.addPage(page));
      return { bytes: await selectedPdf.save(), changed: true };
    }

    const out = await PDFDocument.create();
    const indicesWithContents = indices.filter((i) => pages[i].node.Contents());
    const embedded = indicesWithContents.length ? await out.embedPdf(src, indicesWithContents) : [];
    const embeddedByIndex = new Map(indicesWithContents.map((index, i) => [index, embedded[i]]));
    const m = (MARGINS_MM[s.margin] ?? MARGINS_MM.normal) * MM_TO_PT;
    indices.forEach((index) => {
      const emb = embeddedByIndex.get(index);
      const { width, height } = emb || pages[index].getSize();
      const landscape = s.orientation === 'auto' ? width > height : s.orientation === 'landscape';
      const [W, H] = landscape ? [ph, pw] : [pw, ph];
      const page = out.addPage([W, H]);
      if (emb) {
        let k;
        if (s.scale === 'fit') k = Math.min((W - 2 * m) / emb.width, (H - 2 * m) / emb.height);
        else k = (s.scale === 'actual' ? 100 : s.customScale) / 100;
        const w = emb.width * k; const h = emb.height * k;
        page.drawPage(emb, { x: (W - w) / 2, y: (H - h) / 2, width: w, height: h });
      }
    });
    return { bytes: await out.save(), changed: true };
  } catch (e) {
    console.error('Could Not Relayout PDF:', e);
    if (e?.message === 'Page Range Does Not Match Any Pages') throw e;
    if (hasRange) throw new Error('Could Not Apply Page Range To This PDF. Please Check The Range And Try Again.');
    return { bytes, changed: false };
  }
}

export function loadImageSize(url) {
  return new Promise((resolve) => {
    const i = new Image();
    i.onload = () => resolve({ width: i.naturalWidth, height: i.naturalHeight });
    i.onerror = () => resolve({ width: 0, height: 0 });
    i.src = url;
  });
}
