import { api } from './api';
import { fileKind } from './format';
import { imagePrintHtml, loadImageSize, relayoutPdf, textPrintHtml, PRINT_DEFAULTS } from './printFormat';

export const desktop = typeof window !== 'undefined' ? window.deviqueDesktop || null : null;

export async function fetchJobFile(jobId, fileId) {
  const res = await api(`/shop/jobs/${jobId}/files/${fileId}`, { auth: 'shop', raw: true });
  return res.blob();
}

/** Word -> PDF on the server. null when the server has no converter */
export async function fetchWordAsPdf(job, file) {
  try {
    const res = await api(`/shop/jobs/${job._id}/files/${file._id}/pdf`, { auth: 'shop', raw: true });
    const b = await res.blob();
    return b.size ? new Blob([b], { type: 'application/pdf' }) : null;
  } catch { return null; }
}

const kindOf = (file) => (file.mimeType === 'text/plain' || /\.txt$/i.test(file.originalName) ? 'text' : fileKind(file.mimeType, file.originalName));

const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = reject;
  r.readAsDataURL(blob);
});

/**
 * Builds what will actually be printed, with the file's print settings applied.
 *  -> { type: 'html', html, dataHtml? } for images / text
 *  -> { type: 'pdf', blob, changed } for PDFs
 *  -> { type: 'doc' } for Word files (browser cannot render them)
 */
export async function buildPrintable(job, file, blob, { forDesktop = false } = {}) {
  const s = { ...PRINT_DEFAULTS, ...(file.print || {}) };
  const paper = file.options?.paperSize || 'A4';
  const kind = kindOf(file);
  if (kind === 'image') {
    const src = forDesktop ? await blobToDataUrl(blob) : URL.createObjectURL(blob);
    const natural = await loadImageSize(src);
    return { type: 'html', html: imagePrintHtml(src, s, paper, natural), revoke: forDesktop ? null : src };
  }
  if (kind === 'text') return { type: 'html', html: textPrintHtml(await blob.text(), s, paper) };
  if (kind === 'pdf') {
    const r = await relayoutPdf(new Uint8Array(await blob.arrayBuffer()), s, paper, file.options?.pageRange);
    return { type: 'pdf', blob: r.changed ? new Blob([r.bytes], { type: 'application/pdf' }) : blob, changed: r.changed };
  }
  return { type: 'doc' };
}

// ---------------- print session (overlay + Back To Jobs) ----------------
// The dashboard listens to "dp:print" to show a "Back To Jobs" overlay while the print
// dialog is open, and to return focus to the job card after printing.
const emit = (detail) => window.dispatchEvent(new CustomEvent('dp:print', { detail }));
let current = null;
let lastEnd = null;

/** Ends the current print session: removes the hidden iframe and tells the dashboard */
export function endPrintSession(reason = 'closed') {
  if (!current) return;
  const s = current;
  current = null;
  lastEnd = { jobId: s.jobId, reason };
  clearTimeout(s.timer);
  clearTimeout(s.loadTimer);
  window.removeEventListener('afterprint', s.onAfter);
  if (s.settle) s.settle(); // a print that never opened (e.g. PDF viewer off) must not keep buttons busy
  setTimeout(() => { s.iframe.remove(); if (s.url) URL.revokeObjectURL(s.url); if (s.revoke) URL.revokeObjectURL(s.revoke); }, 1500);
  emit({ state: 'end', reason, jobId: s.jobId });
}

/**
 * Browser printing in a hidden iframe. Never navigates away from the dashboard.
 * Resolves when the print dialog has been opened.
 */
export function printInIframe(printable, { jobId, title, step } = {}) {
  endPrintSession('replaced');
  return new Promise((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.title = 'print';
    Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });
    const session = { iframe, jobId, url: null, revoke: printable.revoke || null };
    let settled = false;
    session.settle = () => { if (!settled) { settled = true; resolve(); } };
    // If the browser cannot open the file in a frame (PDF viewer disabled -> download), stop waiting
    session.loadTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      endPrintSession('error');
      reject(new Error('Could Not Open The Print Window. Please Use Download And Print From Your PDF App.'));
    }, 12000);
    session.onAfter = () => endPrintSession('afterprint');
    window.addEventListener('afterprint', session.onAfter);
    // safety net: a session never stays open for ever
    session.timer = setTimeout(() => endPrintSession('timeout'), 3 * 60 * 1000);
    current = session;
    lastEnd = null;
    emit({ state: 'start', jobId, title, step });

    iframe.onload = () => {
      clearTimeout(session.loadTimer);
      setTimeout(() => {
        if (current !== session) return; // already closed with Back To Jobs
        try {
          const w = iframe.contentWindow;
          // afterprint fires on the iframe window (HTML) and/or the top window (Chrome / Electron)
          try { w.addEventListener('afterprint', session.onAfter); } catch { /* PDF viewer is cross-context */ }
          w.focus();
          w.print();
          session.settle();
        } catch (e) {
          settled = true;
          endPrintSession('error');
          reject(e);
        }
      }, 400);
    };
    if (printable.type === 'html') iframe.srcdoc = printable.html;
    else {
      session.url = URL.createObjectURL(printable.blob);
      iframe.src = session.url;
    }
    document.body.appendChild(iframe);
  });
}

/**
 * Print one job file. Silent desktop printing (Electron) when a printer is chosen,
 * otherwise the browser print dialog. Word files in the browser -> { needsDownload: true }.
 */
export async function printJobFile(job, file, { step } = {}) {
  const blob = await fetchJobFile(job._id, file._id);
  if (desktop) {
    const settings = await desktop.getSettings();
    if (settings?.printerName && settings?.silent) {
      const p = await buildPrintable(job, file, blob, { forDesktop: true });
      const data = p.type === 'pdf' ? await p.blob.arrayBuffer() : await blob.arrayBuffer();
      const r = await desktop.printFile({
        data,
        mimeType: file.mimeType,
        name: file.originalName,
        options: p.type === 'pdf' ? { ...file.options, pageRange: '' } : file.options,
        print: file.print,
        html: p.type === 'html' ? p.html : undefined, relaid: p.type === 'pdf' && p.changed,
      });
      if (!r?.ok) throw new Error(r?.error || 'Desktop Print Failed');
      return { silent: true, printer: settings.printerName };
    }
  }
  const p = await buildPrintable(job, file, blob);
  // Word: downloads and prints from MS Word (Word -> PDF on the server is switched off for now)
  if (p.type === 'doc') return { needsDownload: true };
  await printInIframe(p, { jobId: job._id, title: `Token #${job.token} · ${file.originalName}`, step });
  return { dialog: true };
}

/** Resolves with the end reason once the current print session ends ('none' if no session) */
export function waitForPrintEnd(jobId) {
  return new Promise((resolve) => {
    if (!current) {
      resolve(lastEnd?.jobId === jobId ? lastEnd.reason : 'none');
      return;
    }
    if (jobId && current.jobId !== jobId) { resolve('none'); return; }
    const h = (e) => {
      if (e.detail?.state === 'end' && (!jobId || e.detail.jobId === jobId)) {
        window.removeEventListener('dp:print', h);
        resolve(e.detail.reason);
      }
    };
    window.addEventListener('dp:print', h);
  });
}
