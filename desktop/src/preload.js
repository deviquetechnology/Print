// Exposes a small, safe API to the Devique Print dashboard (window.deviqueDesktop)
const { contextBridge, ipcRenderer } = require('electron');

const allowed = ipcRenderer.sendSync('desktop:is-trusted', window.location.href);

if (allowed) {
  contextBridge.exposeInMainWorld('deviqueDesktop', {
    isDesktop: true,
    version: ipcRenderer.sendSync('desktop:version'),
    getPrinters: () => ipcRenderer.invoke('desktop:printers'),
    getSettings: () => ipcRenderer.invoke('desktop:settings:get'),
    saveSettings: (patch) => ipcRenderer.invoke('desktop:settings:set', patch),
    printFile: (job) => ipcRenderer.invoke('desktop:print-file', job),
    testPrint: (printerName) => ipcRenderer.invoke('desktop:test-print', printerName),
    notify: (n) => ipcRenderer.invoke('desktop:notify', n),
    openSettings: () => ipcRenderer.invoke('desktop:open-settings'),
    reloadApp: () => ipcRenderer.invoke('desktop:reload'),
    backToJobs: () => ipcRenderer.invoke('desktop:back-to-jobs'),
  });
}
