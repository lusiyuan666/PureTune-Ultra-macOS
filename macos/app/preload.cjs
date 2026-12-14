const { contextBridge, ipcRenderer, webUtils } = require('electron')
contextBridge.exposeInMainWorld('pure', {
  invoke: (op, args = {}) => ipcRenderer.invoke('invoke', op, args),
  on: (callback) => ipcRenderer.on('event', (_, kind, data) => callback(kind, data)),
  drop: (files) =>
    ipcRenderer.invoke('drop', files.map((file) => webUtils.getPathForFile(file)).filter(Boolean)),
})
