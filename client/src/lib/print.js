import { api } from './api';

export const desktop = typeof window !== 'undefined' ? window.deviqueDesktop || null : null;

export async function fetchJobFile(jobId, fileId) {
  const res = await api(`/shop/jobs/${jobId}/files/${fileId}`, { auth: 'shop', raw: true });
  return res.blob();
}

/** Browser printing: loads the file in a hidden iframe and calls window.print() */
export function printInIframe(blob, mimeType) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });
    const cleanup = () => setTimeout(() => { iframe.remove(); URL.revokeObjectURL(url); }, 60000);
    iframe.onload = () => {
      setTimeout(() => {
        try {
          iframe.contentWindow.focus();
          iframe.contentWindow.print();
          resolve();
        } catch (e) {
          reject(e);
        }
        cleanup();
      }, 400);
    };
    if (mimeType.startsWith('image/')) {
      iframe.srcdoc = `<!doctype html><html><head><style>@page{margin:8mm}html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center}img{max-width:100%;max-height:100vh;object-fit:contain}</style></head><body><img src="${url}"></body></html>`;
    } else {
      iframe.src = url;
    }
    document.body.appendChild(iframe);
  });
}

/**
 * Print one job file. Uses silent desktop printing (Electron) when available and a printer
 * is chosen, else the browser print dialog.
 * Word files can't be rendered by the browser -> return { needsDownload: true }.
 */
export async function printJobFile(job, file) {
  const blob = await fetchJobFile(job._id, file._id);
  const isDoc = !(file.mimeType === 'application/pdf' || file.mimeType?.startsWith('image/'));
  if (desktop) {
    const settings = await desktop.getSettings();
    if (settings?.printerName && settings?.silent) {
      const data = await blob.arrayBuffer();
      const r = await desktop.printFile({ data, mimeType: file.mimeType, name: file.originalName, options: file.options });
      if (!r?.ok) throw new Error(r?.error || 'Desktop Print Failed');
      return { silent: true, printer: settings.printerName };
    }
  }
  if (isDoc) return { needsDownload: true };
  await printInIframe(blob, file.mimeType);
  return { dialog: true };
}
