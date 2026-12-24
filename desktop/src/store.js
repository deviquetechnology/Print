// Tiny JSON settings store in the user's AppData folder
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const file = () => path.join(app.getPath('userData'), 'settings.json');

function defaults() {
  let webUrl = 'http://localhost:5173';
  try {
    webUrl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8')).webUrl || webUrl;
  } catch { /* use fallback */ }
  if (process.env.DEVIQUE_WEB_URL) webUrl = process.env.DEVIQUE_WEB_URL;
  return { webUrl, printerName: '', silent: true, notify: true, closeToTray: true };
}

function read() {
  try {
    return { ...defaults(), ...JSON.parse(fs.readFileSync(file(), 'utf8')) };
  } catch {
    return defaults();
  }
}

function write(patch) {
  const next = { ...read(), ...patch };
  if (next.webUrl) next.webUrl = String(next.webUrl).trim().replace(/\/+$/, '');
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(next, null, 2));
  return next;
}

module.exports = { read, write };
