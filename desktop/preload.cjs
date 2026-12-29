// Small, explicit bridge for the few things the web UI can't do on its own.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

/** Subscribe to a message from the app; returns a function that unsubscribes. */
const listen = (channel, fn) => {
  const on = (_e, value) => fn(value);
  ipcRenderer.on(channel, on);
  return () => ipcRenderer.removeListener(channel, on);
};

contextBridge.exposeInMainWorld('glassine', {
  desktop: true,
  pickFolder: (current, title) => ipcRenderer.invoke('glassine:pick-folder', current, title),
  pickImport: (kind) => ipcRenderer.invoke('glassine:pick-import', kind),
  // Path of a file or folder dropped on the window (for drag-and-drop import).
  pathForFile: (file) => webUtils.getPathForFile(file),
  setTheme: (pref, accent) => ipcRenderer.send('glassine:theme', pref, accent),
  // Save a print page as a file: { path: '/print/…', name, format: 'pdf' | 'jpg' } → saved path or null.
  exportPage: (opts) => ipcRenderer.invoke('glassine:export', opts),
  askCamera: () => ipcRenderer.invoke('glassine:ask-camera'),
  onOpen: (fn) => listen('glassine:open', fn),
  updates: {
    get: () => ipcRenderer.invoke('glassine:update-get'),
    check: () => ipcRenderer.invoke('glassine:update-check'),
    download: () => ipcRenderer.invoke('glassine:update-download'),
    install: () => ipcRenderer.invoke('glassine:update-install'),
    onChange: (fn) => listen('glassine:update', fn),
  },
  reveal: (absPath) => ipcRenderer.invoke('glassine:reveal', absPath),
});
