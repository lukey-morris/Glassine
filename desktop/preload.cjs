// Small, explicit bridge for the few things the web UI can't do on its own.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('glassine', {
  desktop: true,
  pickFolder: (current) => ipcRenderer.invoke('glassine:pick-folder', current),
  reveal: (absPath) => ipcRenderer.invoke('glassine:reveal', absPath),
});
