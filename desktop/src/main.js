const path = require('path');
const { app, BrowserWindow, ipcMain, Notification, Menu, Tray, shell, nativeImage, dialog } = require('electron');
const store = require('./store');
const { printFile, testPrint } = require('./printing');

let mainWindow = null;
let settingsWindow = null;
let tray = null;
let quitting = false;

const ICON = path.join(__dirname, '..', 'build', 'icon.png');
const SETTINGS_PAGE = path.join(__dirname, 'settings.html');

const webOrigin = () => {
  try { return new URL(store.read().webUrl).origin; } catch { return null; }
};
const isTrusted = (url) => {
  try {
    const u = new URL(url);
    if (u.protocol === 'file:') return path.normalize(decodeURIComponent(u.pathname).replace(/^\/([a-zA-Z]:)/, '$1')) === path.normalize(SETTINGS_PAGE);
    return u.origin === webOrigin();
  } catch { return false; }
};

function createMainWindow() {
  const s = store.read();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'Devique Print',
    icon: ICON,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // keep polling for new jobs when minimised
    },
  });

  mainWindow.loadURL(`${s.webUrl}/dashboard`).catch(() => {});
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame) return;
    mainWindow.loadFile(path.join(__dirname, 'offline.html'), { query: { url: s.webUrl, error: desc } });
  });

  // Links outside the dashboard open in the normal browser. A file preview (blob:) opens in a
  // child window that always has a Close button / Esc, so the dashboard is never replaced.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('blob:') && isTrusted(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { parent: mainWindow, width: 1000, height: 760, autoHideMenuBar: false, title: 'Devique Print – Preview', icon: ICON, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } } };
    }
    if (!isTrusted(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('did-create-window', (child) => attachCloseControls(child));
  mainWindow.webContents.on('will-navigate', (e, url) => {
    // never let a file (blob: / data:) replace the dashboard - there would be no way back
    if (url.startsWith('blob:') || url.startsWith('data:')) { e.preventDefault(); return; }
    if (!isTrusted(url) && !url.startsWith('file:')) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });
  // Alt+Left / Browser Back mouse button -> back to jobs
  mainWindow.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.alt && input.key === 'ArrowLeft') { e.preventDefault(); backToJobs(); }
  });
  mainWindow.on('app-command', (_e, cmd) => { if (cmd === 'browser-backward') backToJobs(); });

  mainWindow.on('close', (e) => {
    if (!quitting && store.read().closeToTray && tray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

const dashboardUrl = () => `${store.read().webUrl}/dashboard`;

/** Back To Jobs: from any page the main window can show, return to the dashboard job list */
function backToJobs() {
  if (!mainWindow || mainWindow.isDestroyed()) return showMain();
  const wc = mainWindow.webContents;
  let onDashboard = false;
  try { onDashboard = new URL(wc.getURL()).pathname.replace(/\/+$/, '') === '/dashboard'; } catch { /* offline page */ }
  // on the dashboard the web app handles Back itself (closes preview / print overlay)
  if (onDashboard) wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  else mainWindow.loadURL(dashboardUrl()).catch(() => {});
  mainWindow.show();
  mainWindow.focus();
  return undefined;
}

/** Every extra window gets Esc / Ctrl+W to close and a Close menu, then focus returns to the dashboard */
function attachCloseControls(win) {
  win.setMenu(Menu.buildFromTemplate([
    { label: '✕ Close (Esc)', click: () => win.close() },
    { label: '← Back To Jobs', click: () => { win.close(); backToJobs(); } },
  ]));
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'Escape' || ((input.control || input.meta) && input.key.toLowerCase() === 'w')) { e.preventDefault(); win.close(); }
  });
  win.on('closed', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus(); });
}

function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) return settingsWindow.focus();
  settingsWindow = new BrowserWindow({
    width: 520,
    height: 640,
    resizable: false,
    title: 'Devique Print – Printer Settings',
    icon: ICON,
    parent: mainWindow || undefined,
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  settingsWindow.loadFile(SETTINGS_PAGE);
  settingsWindow.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') { e.preventDefault(); settingsWindow.close(); }
  });
  settingsWindow.on('closed', () => { settingsWindow = null; if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus(); });
  return settingsWindow;
}

function showMain() {
  if (!mainWindow) createMainWindow();
  mainWindow.show();
  mainWindow.focus();
}

function buildMenu() {
  const template = [
    {
      label: 'App',
      submenu: [
        { label: 'Back To Jobs', accelerator: 'Alt+Left', click: backToJobs },
        { label: 'Printer Settings', accelerator: 'CmdOrCtrl+,', click: openSettings },
        { label: 'Reload Dashboard', accelerator: 'CmdOrCtrl+R', click: () => mainWindow?.loadURL(`${store.read().webUrl}/dashboard`) },
        { type: 'separator' },
        { label: 'Quit', accelerator: 'CmdOrCtrl+Q', click: () => { quitting = true; app.quit(); } },
      ],
    },
    { label: 'View', submenu: [{ role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function buildTray() {
  try {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.setToolTip('Devique Print');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open Dashboard', click: showMain },
      { label: 'Back To Jobs', click: backToJobs },
      { label: 'Printer Settings', click: openSettings },
      { type: 'separator' },
      { label: 'Quit', click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on('click', showMain);
  } catch {
    tray = null;
  }
}

// ---------------- IPC ----------------
const guard = (handler) => (event, ...args) => {
  if (!isTrusted(event.senderFrame?.url || event.sender.getURL())) throw new Error('Not Allowed');
  return handler(event, ...args);
};

ipcMain.on('desktop:is-trusted', (event, url) => { event.returnValue = isTrusted(url); });
ipcMain.on('desktop:version', (event) => { event.returnValue = app.getVersion(); });

ipcMain.handle('desktop:printers', guard(async (event) => {
  const printers = await event.sender.getPrintersAsync();
  return printers.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: !!p.isDefault, status: p.status }));
}));
ipcMain.handle('desktop:settings:get', guard(() => store.read()));
ipcMain.handle('desktop:settings:set', guard((_e, patch = {}) => {
  const before = store.read();
  const clean = {};
  if (typeof patch.printerName === 'string') clean.printerName = patch.printerName;
  if (typeof patch.silent === 'boolean') clean.silent = patch.silent;
  if (typeof patch.notify === 'boolean') clean.notify = patch.notify;
  if (typeof patch.closeToTray === 'boolean') clean.closeToTray = patch.closeToTray;
  if (typeof patch.webUrl === 'string') {
    try {
      const u = new URL(patch.webUrl);
      if (!['http:', 'https:'].includes(u.protocol)) throw new Error();
      clean.webUrl = patch.webUrl;
    } catch { throw new Error('Invalid Web URL'); }
  }
  const next = store.write(clean);
  if (clean.webUrl && clean.webUrl.replace(/\/+$/, '') !== before.webUrl) mainWindow?.loadURL(`${next.webUrl}/dashboard`);
  return next;
}));
ipcMain.handle('desktop:print-file', guard((_e, job) => printFile(job, store.read().printerName)));
ipcMain.handle('desktop:test-print', guard((_e, printerName) => testPrint(printerName || store.read().printerName)));
ipcMain.handle('desktop:notify', guard((_e, n = {}) => {
  if (!store.read().notify || !Notification.isSupported()) return false;
  const note = new Notification({ title: String(n.title || 'Devique Print').slice(0, 80), body: String(n.body || '').slice(0, 200), icon: ICON });
  note.on('click', showMain);
  note.show();
  if (mainWindow && !mainWindow.isFocused()) mainWindow.flashFrame(true);
  return true;
}));
ipcMain.handle('desktop:open-settings', guard(() => { openSettings(); return true; }));
ipcMain.handle('desktop:reload', guard(() => { mainWindow?.loadURL(`${store.read().webUrl}/dashboard`); return true; }));
ipcMain.handle('desktop:back-to-jobs', guard(() => { backToJobs(); return true; }));

// ---------------- App lifecycle ----------------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showMain);
  app.setAppUserModelId('in.deviquetechnology.print'); // needed for Windows notifications
  app.whenReady().then(() => {
    buildMenu();
    buildTray();
    createMainWindow();
    if (!store.read().printerName) {
      setTimeout(() => {
        dialog.showMessageBox(mainWindow, { type: 'info', title: 'Choose Printer', message: 'Choose Your Printer For One Click Silent Printing.', buttons: ['Open Printer Settings', 'Later'] })
          .then((r) => r.response === 0 && openSettings());
      }, 2500);
    }
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('activate', showMain);
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
