// Small, explicit bridge for the few things the web UI can't do on its own.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('glassine', {
  desktop: true,
  pickFolder: (current) => ipcRenderer.invoke('glassine:pick-folder', current),
  pickImport: (kind) => ipcRenderer.invoke('glassine:pick-import', kind),
  // Path of a file or folder dropped on the window (for drag-and-drop import).
  pathForFile: (file) => webUtils.getPathForFile(file),
  setTheme: (pref) => ipcRenderer.send('glassine:theme', pref),
  reveal: (absPath) => ipcRenderer.invoke('glassine:reveal', absPath),
});
