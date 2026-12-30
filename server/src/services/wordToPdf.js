/**
 * Word / ODT / RTF -> PDF with LibreOffice (installed by server/Dockerfile).
 * Used for exact page counts (Bug #10) and for printing Word files from the browser.
 * One conversion at a time per process keeps memory low on small instances.
 */
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SOFFICE = process.env.SOFFICE_PATH || 'soffice';
let queue = Promise.resolve();

async function convertBuffer(buffer, ext, timeoutMs = 60000) {
  const run = async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dp-word-'));
    try {
      const input = path.join(dir, `in${ext}`);
      await fs.promises.writeFile(input, buffer);
      await new Promise((ok, bad) => execFile(
        SOFFICE,
        ['--headless', '--norestore', `-env:UserInstallation=file://${dir}/profile`, '--convert-to', 'pdf', '--outdir', dir, input],
        { timeout: timeoutMs },
        (e) => (e ? bad(e) : ok()),
      ));
      return await fs.promises.readFile(path.join(dir, 'in.pdf'));
    } finally {
      fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

module.exports = { convertBuffer, SOFFICE };
