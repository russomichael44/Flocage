const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('flocage', {
  isElectron: true,
  saveFile: (name, bytes) => ipcRenderer.invoke('save-file', name, bytes),
});
