const { contextBridge, ipcRenderer, webUtils, webFrame } = require('electron')
ipcRenderer.on('releaseIdle',()=>{if(document.hidden)webFrame.clearCache()})
contextBridge.exposeInMainWorld('pure', {
  invoke: (op, args = {}) => ipcRenderer.invoke('invoke', op, args),
  on: (callback) => ipcRenderer.on('event', (_, kind, data) => callback(kind, data)),
  drop: (files) =>
    ipcRenderer.invoke('drop', files.map((file) => webUtils.getPathForFile(file)).filter(Boolean)),
})
