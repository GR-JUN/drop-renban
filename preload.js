const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (name) => (...args) => ipcRenderer.invoke(name, ...args);
contextBridge.exposeInMainWorld('renban', {
  pathOf: (file) => webUtils.getPathForFile(file),
  getState: call('get-state'),
  takeLaunchFiles: call('take-launch-files'),
  onLaunchFiles: (fn) => ipcRenderer.on('launch-files', () => fn()),
  saveSettings: call('save-settings'),
  rename: call('rename'),
  undo: call('undo'),
  pickFiles: call('pick-files'),
  pickImage: call('pick-image'),
  resetImage: call('reset-image'),
  quit: call('quit'),
});
