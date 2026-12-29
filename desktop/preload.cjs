// The one bridge between the page and Windows. The page works without it (later: a phone app).
const { contextBridge, ipcRenderer } = require('electron');

const call = name => async (...args) => {
  const r = await ipcRenderer.invoke(`sw:${name}`, ...args);
  if (r.error) throw new Error(r.error);
  return r.value;
};
contextBridge.exposeInMainWorld('sheepwatch', Object.fromEntries(
  ['state', 'prefs', 'check', 'add', 'addByAddress', 'edit', 'removeRecorder', 'removeCamera'].map(n => [n, call(n)])));
