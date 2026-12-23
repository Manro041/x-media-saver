const { contextBridge, ipcRenderer } = require('electron');

const serverBaseUrl = ipcRenderer.sendSync('xsave:get-server-url-sync');

contextBridge.exposeInMainWorld('xsaveDesktop', {
  isElectron: true,
  platform: process.platform,
  serverBaseUrl: serverBaseUrl || 'http://127.0.0.1:3789',
  chooseDownloadDir: () => ipcRenderer.invoke('xsave:choose-dir'),
  getDefaultDownloadDir: () => ipcRenderer.invoke('xsave:get-default-dir'),
  readClipboard: () => ipcRenderer.invoke('xsave:read-clipboard'),
  openPath: (targetPath) => ipcRenderer.invoke('xsave:open-path', targetPath),
  showItemInFolder: (targetPath) => ipcRenderer.invoke('xsave:show-in-folder', targetPath),
  saveBinaryFile: (payload) => ipcRenderer.invoke('xsave:save-binary', payload),
  downloadMediaUrl: (payload) => ipcRenderer.invoke('xsave:download-url', payload),
});
