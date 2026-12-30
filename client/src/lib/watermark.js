import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';
import { api } from './api';

const safeLabel = (name) => String(name || 'Devique Print Shop').replace(/[<>\r\n]/g, ' ').slice(0, 80);

async function watermarkPdf(blob, label) {
  const pdf = await PDFDocument.load(await blob.arrayBuffer());
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const stamp = `${label} · Devique Print`;
  for (const page of pdf.getPages()) {
    const { width, height } = page.getSize();
    page.drawText(stamp, { x: Math.max(14, width * 0.06), y: height * 0.48, size: Math.max(14, Math.min(24, width / 24)), font, color: rgb(0.25, 0.25, 0.25), opacity: 0.22, rotate: degrees(32) });
    page.drawText(`Downloaded from ${label} · ${new Date().toLocaleDateString()}`, { x: 16, y: 10, size: 8, font, color: rgb(0.35, 0.35, 0.35), opacity: 0.7 });
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}

async function watermarkImage(blob, label) {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const size = Math.max(14, Math.round(Math.min(canvas.width, canvas.height) / 24));
    ctx.save(); ctx.globalAlpha = 0.25; ctx.fillStyle = '#222'; ctx.font = `bold ${size}px sans-serif`;
    ctx.translate(canvas.width / 2, canvas.height / 2); ctx.rotate(-Math.PI / 7);
    const stamp = `${label} · Devique Print`;
    for (let y = -canvas.height; y < canvas.height; y += size * 5) {
      for (let x = -canvas.width; x < canvas.width; x += size * 10) ctx.fillText(stamp, x, y);
    }
    ctx.restore();
    const type = blob.type === 'image/jpeg' || blob.type === 'image/webp' ? blob.type : 'image/png';
    return await new Promise((resolve, reject) => canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Could not watermark this image.')), type, 0.92));
  } finally { bitmap.close?.(); }
}

export async function markForShopDownload(blob, mimeType, shopName) {
  const label = safeLabel(shopName);
  const type = String(mimeType || blob.type || '').toLowerCase();
  if (type === 'application/pdf' || type.endsWith('+pdf')) return watermarkPdf(blob, label);
  if (type.startsWith('image/')) return watermarkImage(blob, label);
  return blob;
}

export async function downloadShopFile(path, file, shopName) {
  const officeFile = /\.(docx?|odt|rtf)$/i.test(file.originalName || '');
  const textFile = /\.txt$/i.test(file.originalName || '');
  const requestPath = officeFile ? `${path.split('?')[0]}/pdf` : path;
  const response = await api(requestPath, { auth: 'shop', raw: true });
  const source = await response.blob();
  const label = safeLabel(shopName);
  const output = textFile
    ? new Blob([`Downloaded from ${label} · Devique Print · ${new Date().toLocaleDateString()}\n${'—'.repeat(48)}\n\n`, source], { type: 'text/plain;charset=utf-8' })
    : await markForShopDownload(source, officeFile ? 'application/pdf' : (file.mimeType || source.type), shopName);
  const fileName = officeFile ? `${(file.originalName || 'document').replace(/\.[^.]+$/, '')}.pdf` : (file.originalName || 'shop-file');
  const url = URL.createObjectURL(output);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { watermarked: output !== source };
}

export async function downloadMarkedBlob(blob, fileName, shopName) {
  const output = await markForShopDownload(blob, blob.type || 'application/pdf', shopName);
  const url = URL.createObjectURL(output);
  const a = document.createElement('a');
  a.href = url; a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
