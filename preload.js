const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('api', {
  getGraphData: () => ipcRenderer.invoke('get-graph-data'),
  openFile: (filePath) => ipcRenderer.invoke('open-file', filePath),
  revealFile: (filePath) => ipcRenderer.invoke('reveal-file', filePath),
  onGraphUpdated: (cb) => ipcRenderer.on('graph-updated', (_, data) => cb(data)),
  onShowToast: (cb) => ipcRenderer.on('show-toast', (_, msg) => cb(msg)),
  windowMinimize: () => ipcRenderer.send('window-minimize'),
  windowMaximize: () => ipcRenderer.send('window-maximize'),
  windowClose: () => ipcRenderer.send('window-close')
})
