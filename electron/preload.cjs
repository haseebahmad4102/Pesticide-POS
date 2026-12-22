// The only surface the web UI can reach.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('pos', {
  call: (method, params, token) => ipcRenderer.invoke('pos:call', method, params, token),
  print: (html, options) => ipcRenderer.invoke('pos:print', html, options),
  savePdf: (html, options) => ipcRenderer.invoke('pos:savePdf', html, options),
  printRaster: (html, options) => ipcRenderer.invoke('pos:printRaster', html, options),
  listPrinters: () => ipcRenderer.invoke('pos:listPrinters'),
  chooseSaveFile: (name) => ipcRenderer.invoke('pos:chooseSaveFile', name),
  chooseOpenFile: () => ipcRenderer.invoke('pos:chooseOpenFile'),
  cloud: (action, token, details) => ipcRenderer.invoke('pos:cloud', action, token, details),
  cloudBackup: (action, token, name) => ipcRenderer.invoke('pos:cloudBackup', action, token, name),
})
