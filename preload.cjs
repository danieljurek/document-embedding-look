const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('explorer', {
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),
  models: () => ipcRenderer.invoke('models'),
  settings: () => ipcRenderer.invoke('settings'),
  saveSettings: settings => ipcRenderer.invoke('save-settings', settings),
  index: (folder, model) => ipcRenderer.invoke('index', folder, model),
  document: id => ipcRenderer.invoke('document', id),
  onProgress: callback => ipcRenderer.on('progress', (_event, done, total) => callback(done, total)),
});
