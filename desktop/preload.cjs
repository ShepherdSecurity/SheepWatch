// The one bridge between the page and Windows. The page works without it (later: a phone app).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sheepwatch', {
  state: () => ipcRenderer.invoke('sw:state'),
});
