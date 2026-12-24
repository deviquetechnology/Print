/**
 * Silent printing helpers.
 *  - Images  -> hidden BrowserWindow + webContents.print({ silent: true, deviceName })
 *  - PDF     -> Windows: pdf-to-printer (bundled SumatraPDF, supports printer, copies, duplex, mono, pages)
 *               Other OS: hidden BrowserWindow + webContents.print (best effort)
 *  - Word    -> Windows: "PrintTo" shell verb (needs MS Word / WordPad installed)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { BrowserWindow } = require('electron');

const PAGE_SIZES = { A4: 'A4', A3: 'A3', A5: 'A5', Letter: 'Letter', Legal: 'Legal' };

function tempFile(name, data) {
  const ext = path.extname(name || '').toLowerCase() || '.bin';
  const p = path.join(os.tmpdir(), `devique-${crypto.randomBytes(8).toString('hex')}${ext}`);
  fs.writeFileSync(p, Buffer.from(data));
  setTimeout(() => fs.rm(p, { force: true }, () => {}), 10 * 60 * 1000); // clean temp after 10 min
  return p;
}

// "1-3,5" -> [{from:0,to:2},{from:4,to:4}] (Electron pageRanges are 0-based)
function pageRanges(range) {
  if (!range) return undefined;
  return range.split(',').map((part) => {
    const [a, b] = part.split('-').map((n) => parseInt(n.trim(), 10));
    return { from: Math.max(0, a - 1), to: Math.max(0, (b || a) - 1) };
  });
}

function printWithWebContents(url, printerName, options = {}) {
  return new Promise((resolve) => {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
    const done = (r) => { if (!win.isDestroyed()) win.close(); resolve(r); };
    win.webContents.once('did-fail-load', (_e, _c, desc) => done({ ok: false, error: desc }));
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        win.webContents.print(
          {
            silent: true,
            deviceName: printerName,
            printBackground: true,
            copies: options.copies || 1,
            color: options.color === 'color',
            duplexMode: options.sides === 'double' ? 'longEdge' : 'simplex',
            pageSize: PAGE_SIZES[options.paperSize] || 'A4',
            pageRanges: pageRanges(options.pageRange),
            margins: { marginType: 'default' },
          },
          (success, failureReason) => done(success ? { ok: true } : { ok: false, error: failureReason || 'Print Failed' })
        );
      }, 500);
    });
    win.loadURL(url);
  });
}

function imageHtml(filePath) {
  const src = `file:///${filePath.replace(/\\/g, '/')}`;
  const html = `<!doctype html><html><head><style>@page{margin:8mm}html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center}img{max-width:100%;max-height:100vh;object-fit:contain}</style></head><body><img src="${src}"></body></html>`;
  const p = tempFile('page.html', Buffer.from(html));
  return `file:///${p.replace(/\\/g, '/')}`;
}

async function printPdfWindows(filePath, printerName, o) {
  // pdf-to-printer ships SumatraPDF.exe; inside asar it must be read from app.asar.unpacked
  const ptp = require('pdf-to-printer');
  const sumatra = path.join(path.dirname(require.resolve('pdf-to-printer')), 'SumatraPDF-3.4.6-32.exe').replace('app.asar', 'app.asar.unpacked');
  const opts = {
    printer: printerName,
    copies: o.copies || 1,
    monochrome: o.color !== 'color',
    side: o.sides === 'double' ? 'duplexlong' : 'simplex',
    paperSize: o.paperSize || 'A4',
    scale: 'fit',
  };
  if (o.pageRange) opts.pages = o.pageRange;
  if (fs.existsSync(sumatra)) opts.sumatraPdfPath = sumatra;
  await ptp.print(filePath, opts);
  return { ok: true };
}

function printWordWindows(filePath, printerName) {
  return new Promise((resolve) => {
    const ps = `Start-Process -FilePath '${filePath.replace(/'/g, "''")}' -Verb PrintTo -ArgumentList '"${printerName.replace(/'/g, "''")}"' -WindowStyle Hidden`;
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 60000 }, (err) =>
      resolve(err ? { ok: false, error: 'Word Print Failed. Is MS Word Installed?' } : { ok: true }));
  });
}

async function printFile({ data, mimeType = '', name = 'file', options = {} }, printerName) {
  if (!printerName) return { ok: false, error: 'Choose A Printer In Desktop Settings First' };
  const filePath = tempFile(name, data);
  try {
    if (mimeType.startsWith('image/')) return await printWithWebContents(imageHtml(filePath), printerName, options);
    if (mimeType === 'application/pdf') {
      if (process.platform === 'win32') return await printPdfWindows(filePath, printerName, options);
      return await printWithWebContents(`file:///${filePath}`, printerName, options);
    }
    if (/\.docx?$/i.test(name) && process.platform === 'win32') {
      if (options.copies > 1) {
        for (let i = 0; i < options.copies; i += 1) {
          // eslint-disable-next-line no-await-in-loop
          const r = await printWordWindows(filePath, printerName);
          if (!r.ok) return r;
        }
        return { ok: true };
      }
      return await printWordWindows(filePath, printerName);
    }
    return { ok: false, error: 'This File Type Cannot Be Printed Silently. Please Download It.' };
  } catch (e) {
    return { ok: false, error: e.message || 'Print Failed' };
  }
}

async function testPrint(printerName) {
  const html = '<!doctype html><html><body style="font-family:Segoe UI,Arial;padding:40px"><h1 style="color:#1B55F5">Devique Print</h1><p>Test Page – Your Printer Is Connected.</p><p style="color:#888">' + new Date().toLocaleString('en-IN') + '</p></body></html>';
  const p = tempFile('test.html', Buffer.from(html));
  return printWithWebContents(`file:///${p.replace(/\\/g, '/')}`, printerName, { copies: 1 });
}

module.exports = { printFile, testPrint };
