// The one bridge between the page and Windows. The page works without it (later: a phone app).
const { contextBridge, ipcRenderer } = require('electron');

const call = name => async (...args) => {
  const r = await ipcRenderer.invoke(`sw:${name}`, ...args);
  if (r.error) throw new Error(r.error);
  return r.value;
};
contextBridge.exposeInMainWorld('sheepwatch', Object.fromEntries(
  ['state', 'prefs', 'check', 'add', 'addByAddress', 'edit', 'removeRecorder', 'removeCamera', 'unlock', 'lock', 'quit', 'refused', 'renameCamera', 'setLarger', 'setCodec', 'moveCamera', 'arrange', 'replayCheck', 'replayStop', 'saveView', 'removeView', 'startOn', 'setPin', 'autostart', 'setDecoding', 'setMotionBoxes', 'motionReport', 'decodeError', 'decoders', 'export', 'import', 'updateState', 'updateCheck', 'updateDownload', 'updateInstall']
    .map(n => [n, call(n)])));
contextBridge.exposeInMainWorld('sheepwatchEvents', { onAskPin: fn => ipcRenderer.on('sw:askPin', () => fn()), onUpdate: fn => ipcRenderer.on('sw:update', () => fn()), onPcLock: fn => ipcRenderer.on('sw:pcLock', (_e, locked) => fn(locked)) });
