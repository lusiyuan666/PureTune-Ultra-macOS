const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('compact', {
  call: (op, value) => ipcRenderer.invoke('mini', op, value),
  listen: (fn) => ipcRenderer.on('mini-data', (_, kind, data) => fn(kind, data)),
})
