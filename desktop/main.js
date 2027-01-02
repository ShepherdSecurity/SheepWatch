// SheepWatch for Windows: the web page in web/, in its own window, with the video engine behind it.
// It only shows cameras. It never records.
import { app, BrowserWindow, dialog, ipcMain, net, powerMonitor, powerSaveBlocker, protocol, safeStorage, session, Menu } from 'electron';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Engine } from './engine.js';
import { createLog, scrub } from './log.js';
import { saveMotionReport } from './motion-reports.js';
import { loadConfig } from './config-store.js';
import { Recorders } from './recorders.js';
import { BRANDS } from './brands.js';
import { PinGate } from './pin.js';
import { applyDecoding, decodingOf, decodingFor, graphicsLine, driverVersions, Decoders } from './decoding.js';
import { isKiosk, windowOptions, secondStart } from './kiosk.js';
import { createPcLock } from './pc-lock.js';
import { createUpdates, CHECK_EVERY } from './updates.js';
import { saveResume, takeResume, dropResume } from './resume.js';

const here = dirname(fileURLToPath(import.meta.url));
const WEB = join(here, '..', 'web');
const SCHEME = 'sheepwatch';
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

if (!app.requestSingleInstanceLock()) app.exit(0);
else start();

function start() {
  // Set when an update restarted the app: it comes back in the same mode and view.
  const resumeFile = join(app.getPath('userData'), 'resume.json');
  const resumed = takeResume(resumeFile);
  let resumeView = resumed;
  let kiosk = isKiosk(process.argv) || !!resumed?.kiosk;
  let win = null;
  const configFile = join(app.getPath('userData'), 'config.json');
  const exe = app.isPackaged ? join(process.resourcesPath, 'go2rtc', 'go2rtc.exe') : join(here, '..', 'vendor', 'go2rtc', 'go2rtc.exe');
  const atStart = loadConfig(configFile).config;
  const decodingNow = decodingFor(atStart); // changing it needs a restart
  applyDecoding(decodingNow, app.commandLine);
  const decoders = new Decoders();
  let recorders = null;
  const log = createLog({ file: join(app.getPath('userData'), 'sheepwatch.log'), hidden: () => recorders?.privateWords() ?? [] });
  // Graphics card and decode error lines, also for Camera health's Copy report.
  const graphicsLog = [];
  function note(line, versions) {
    log(line, versions);
    let words = [];
    try { words = recorders?.privateWords() ?? []; } catch { /* settings unreadable */ }
    graphicsLog.push(`${new Date().toISOString()} ${scrub(line, words, versions)}`);
    if (graphicsLog.length > 50) graphicsLog.splice(1, 1); // the first line says how it started
  }
  app.on('child-process-gone', (_e, d) => note(`${d.type === 'GPU' ? 'graphics process' : `${d.type} process`} gone: ${d.reason}, exit code ${d.exitCode}`));
  const engine = new Engine({ exe, dir: join(app.getPath('userData'), 'engine'), log });
  // Replay has its own copy of the engine: adding a stream to the live one would restart every picture.
  const replayer = new Engine({ exe, dir: join(app.getPath('userData'), 'replay'), log });
  let replayTimer = null;
  const stopReplay = () => { clearTimeout(replayTimer); replayer.stop(); };
  const pcLock = createPcLock({
    blocker: powerSaveBlocker,
    kiosk: () => kiosk,
    tell: locked => {
      if (locked) stopReplay();
      if (win && !win.isDestroyed()) win.webContents.send('sw:pcLock', locked);
    },
  });

  recorders = new Recorders({ file: configFile, safeStorage, changed: async () => { if (engine.available) await engine.start(recorders.streams()); } });

  const gate = new PinGate();
  let unlocked = false;
  let quitting = false;
  const pin = () => loadConfig(configFile).config.pin;
  const locked = () => !!pin() && !unlocked;
  const autostart = () => app.getLoginItemSettings({ args: ['--kiosk'] }).openAtLogin;

  // Only our own page may ask; setup is closed in kiosk mode and behind the PIN.
  function handle(channel, fn, { setup = true } = {}) {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!event.senderFrame?.url.startsWith(`${SCHEME}://app/`)) throw new Error('Not allowed');
      if (setup && kiosk) throw new Error('Setup is closed in kiosk mode.');
      if (setup && locked()) throw new Error('Type the setup PIN first.');
      try { return { value: await fn(...args) }; } catch (e) { return { error: e.message }; }
    });
  }

  function open() {
    win = new BrowserWindow(windowOptions(kiosk, join(here, 'preload.cjs')));
    if (!kiosk) win.maximize();
    win.once('ready-to-show', () => win.show());
    decoders.clear();
    try {
      // Only listens to Chromium's media log, for Camera health.
      win.webContents.debugger.attach('1.3');
      win.webContents.debugger.on('message', (_e, method, params) => decoders.take(method, params));
      win.webContents.debugger.sendCommand('Media.enable').catch(e => log(e.message));
    } catch (e) { log(e.message); }
    win.loadURL(`${SCHEME}://app/index.html`);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`${SCHEME}://app/`)) e.preventDefault(); });
    win.webContents.on('render-process-gone', () => setTimeout(() => win && !win.isDestroyed() && win.reload(), 1000));
    win.webContents.on('unresponsive', () => win.webContents.forcefullyCrashRenderer());
    win.on('closed', () => { win = null; });
    win.on('session-end', () => { quitting = true; }); // never hold up a Windows shutdown
    win.on('close', event => {
      // In kiosk mode with a PIN, closing asks for it.
      if (!kiosk || quitting || !pin() || win.webContents.isCrashed()) return;
      event.preventDefault();
      win.webContents.send('sw:askPin');
    });
    pcLock.hold();
  }

  function setKiosk(on) {
    if (on === kiosk) return;
    kiosk = on;
    const old = win;
    open(); // a fresh window: frame and dev tools can't be changed on a live one
    old?.destroy();
  }

  app.on('second-instance', (_e, argv) => secondStart(win, argv, setKiosk));
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { engine.stop(); stopReplay(); });
  process.on('exit', () => { engine.stop(); stopReplay(); });
  process.on('uncaughtException', e => { log(e.message); engine.stop(); stopReplay(); app.exit(1); });

  // A copy built by hand has nowhere to get updates from. That isn't an error.
  const handBuilt = app.isPackaged && !existsSync(join(process.resourcesPath, 'app-update.yml'));

  /** null when run from source, built by hand, or if the updater can't load: the cameras work without it. */
  async function loadUpdater() {
    if (!app.isPackaged || handBuilt) return null;
    try { return (await import('electron-updater')).default.autoUpdater; } catch (e) { log(e.message); return null; }
  }

  app.whenReady().then(async () => {
    const updates = createUpdates({
      updater: await loadUpdater(),
      current: app.getVersion(),
      handBuilt,
      log,
      changed: () => { if (win && !win.isDestroyed()) win.webContents.send('sw:update'); },
    });
    Menu.setApplicationMenu(null);
    log(`SheepWatch ${app.getVersion()} started`);
    app.getGPUInfo('complete').catch(() => null).then(info => note(graphicsLine({ info, saved: decodingOf(atStart), running: decodingNow, argv: process.argv.slice(1) }), driverVersions(info)));
    protocol.handle(SCHEME, request => {
      const file = normalize(join(WEB, decodeURIComponent(new URL(request.url).pathname)));
      if (!file.startsWith(WEB + sep)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
    session.defaultSession.setPermissionRequestHandler((_w, permission, done) => done(permission === 'fullscreen' || permission === 'clipboard-sanitized-write'));
    // The engine wants a login and its own origin. They are added here, so the page never holds the password.
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['ws://127.0.0.1/*', 'http://127.0.0.1/*'] }, (details, done) => {
      const headers = details.requestHeaders;
      const info = [engine.info, replayer.info].find(i => i && new URL(details.url).port === String(i.port));
      if (info) {
        headers.Authorization = 'Basic ' + Buffer.from(`${info.username}:${info.password}`).toString('base64');
        headers.Origin = `http://127.0.0.1:${info.port}`;
      }
      done({ requestHeaders: headers });
    });
    handle('sw:state', () => ({
      version: app.getVersion(),
      kiosk,
      engine: { ready: !!engine.child, url: engine.info?.url ?? null, installed: engine.available },
      brands: BRANDS.map(({ id, name }) => ({ id, name })),
      ...recorders.view(),
      ...(resumeView && { viewId: resumeView.viewId }),
      // Nothing about updates on a kiosk or locked screen: the notice waits in Setup, behind the PIN.
      updateDot: !kiosk && !pin() && !!updates.view().newer,
      locked: locked(),
      pcLocked: pcLock.locked,
      autostart: autostart(),
      decodingNow,
      graphicsLog,
    }), { setup: false });
    handle('sw:unlock', value => { gate.check(pin(), value); unlocked = true; }, { setup: false });
    handle('sw:lock', () => { unlocked = false; }, { setup: false });
    handle('sw:quit', value => { if (pin()) gate.check(pin(), value); quitting = true; app.quit(); }, { setup: false });
    handle('sw:refused', id => recorders.markRefused(id), { setup: false });
    handle('sw:setCodec', (id, codec) => recorders.setCodec(id, codec), { setup: false }); // seen on the live screen, kiosk too
    handle('sw:renameCamera', (id, text) => recorders.renameCamera(id, text));
    handle('sw:setLarger', (id, on) => recorders.setLarger(id, on));
    handle('sw:moveCamera', (id, to) => recorders.moveCamera(id, to));
    handle('sw:arrange', (viewId, layout) => recorders.arrange(viewId, layout));
    handle('sw:replayCheck', async (cameraId, secondsBack) => {
      stopReplay();
      const { url, ...found } = await recorders.replay(cameraId, secondsBack);
      if (!found.ok) return found;
      if (!replayer.available) throw new Error('The video engine is missing. Install SheepWatch again.');
      const info = await replayer.start([{ name: 'replay', url }]);
      // Stops by itself if the page never says it's finished.
      replayTimer = setTimeout(stopReplay, (found.end - found.begin + 60) * 1000);
      return { ...found, ws: `${info.url}?src=replay` };
    });
    handle('sw:replayStop', stopReplay, { setup: false });
    handle('sw:saveView', form => recorders.saveView(form));
    handle('sw:removeView', id => recorders.removeView(id));
    handle('sw:startOn', id => { resumeView = null; recorders.startOn(id); });
    handle('sw:setPin', value => { recorders.setPin(value); unlocked = true; });
    handle('sw:setDecoding', value => {
      if (!recorders.setDecoding(value)) return;
      log(`video decoding set to ${value}; restarting`);
      // A moment for the answer to reach the page.
      setTimeout(() => { quitting = true; app.relaunch(); app.quit(); }, 200);
    });
    handle('sw:setMotionBoxes', on => recorders.setMotionBoxes(on));
    handle('sw:decodeError', ({ id, codec, error } = {}) => {
      const number = loadConfig(configFile).config.cameras.findIndex(c => c.id === id) + 1;
      // "cam #", because a camera's own name may be "Camera 3" and names are taken out of the log.
      note(`decode error on cam #${number || '?'} (${codec === 'H265' || codec === 'H264' ? codec : '?'}): ${String(error || 'no error text').slice(0, 300)}`);
    }, { setup: false });
    handle('sw:decoders', () => decoders.list(), { setup: false });
    // From Details, which a kiosk has too. The camera goes by number, as in Camera health.
    handle('sw:motionReport', (id, text) => {
      const number = loadConfig(configFile).config.cameras.findIndex(c => c.id === id) + 1;
      saveMotionReport({ dir: join(app.getPath('userData'), 'motion-reports'), number, text, version: app.getVersion() });
    }, { setup: false });
    handle('sw:autostart', on => app.setLoginItemSettings({ openAtLogin: !!on, args: ['--kiosk'] }));
    handle('sw:export', async () => {
      const r = await dialog.showSaveDialog(win, { defaultPath: 'sheepwatch-settings.json', filters: [{ name: 'Settings', extensions: ['json'] }] });
      if (r.canceled) return false;
      writeFileSync(r.filePath, JSON.stringify(recorders.exportData(), null, 2));
      return true;
    });
    handle('sw:import', async () => {
      const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Settings', extensions: ['json'] }], properties: ['openFile'] });
      if (r.canceled) return null;
      if (statSync(r.filePaths[0]).size > 2e6) throw new Error("That isn't a SheepWatch backup file.");
      let data;
      try { data = JSON.parse(readFileSync(r.filePaths[0], 'utf8')); } catch { throw new Error("That isn't a SheepWatch backup file."); }
      return recorders.importData(data);
    });
    handle('sw:prefs', prefs => { resumeView = null; if (!locked()) recorders.prefs(prefs); }, { setup: false }); // locked changes aren't saved
    handle('sw:updateState', () => updates.view());
    handle('sw:updateCheck', () => updates.check());
    handle('sw:updateDownload', () => updates.download());
    handle('sw:updateInstall', viewId => updates.install({
      before: () => {
        saveResume(resumeFile, { kiosk, viewId });
        quitting = true;
        stopReplay();
        engine.stop(); // the installer can't replace a running engine
      },
      failed: () => {
        quitting = false;
        dropResume(resumeFile);
        engine.start(recorders.streams()).catch(e => log(e.message));
      },
    }));
    handle('sw:check', form => recorders.check(form));
    handle('sw:add', (checkId, picked) => recorders.add(checkId, picked));
    handle('sw:addByAddress', form => recorders.addByAddress(form));
    handle('sw:edit', (id, form) => recorders.edit(id, form));
    handle('sw:removeRecorder', id => recorders.removeRecorder(id));
    handle('sw:removeCamera', id => recorders.removeCamera(id));
    engine.killLeftover();
    replayer.killLeftover();
    await recorders.preflight().catch(e => log(e.message));
    if (engine.available) await engine.start(recorders.streams()).catch(e => log(e.message));
    powerMonitor.on('lock-screen', () => pcLock.lock());
    powerMonitor.on('unlock-screen', () => pcLock.unlock());
    // Started while already locked: there was no event for it.
    if (powerMonitor.getSystemIdleState(1) === 'locked') pcLock.lock();
    open();
    updates.check();
    setInterval(() => updates.check(), CHECK_EVERY);
  });
}
