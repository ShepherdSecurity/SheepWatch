// SheepWatch for Windows: the web page in web/, in its own window, with the video engine behind it.
// It only shows cameras. It never records.
import { app, BrowserWindow, ipcMain, net, powerSaveBlocker, protocol, session, Menu } from 'electron';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Engine } from './engine.js';
import { loadConfig } from './config-store.js';
import { isKiosk, windowOptions, secondStart } from './kiosk.js';

const here = dirname(fileURLToPath(import.meta.url));
const WEB = join(here, '..', 'web');
const SCHEME = 'sheepwatch';
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

if (!app.requestSingleInstanceLock()) app.exit(0);
else start();

function start() {
  let kiosk = isKiosk(process.argv);
  let win = null;
  let awake = null;
  const configFile = join(app.getPath('userData'), 'config.json');
  const exe = app.isPackaged ? join(process.resourcesPath, 'go2rtc', 'go2rtc.exe') : join(here, '..', 'vendor', 'go2rtc', 'go2rtc.exe');
  const engine = new Engine({ exe, dir: join(app.getPath('userData'), 'engine'), log: line => console.log(String(line).trimEnd()) });

  function open() {
    win = new BrowserWindow(windowOptions(kiosk, join(here, 'preload.cjs')));
    if (!kiosk) win.maximize();
    win.once('ready-to-show', () => win.show());
    win.loadURL(`${SCHEME}://app/index.html`);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`${SCHEME}://app/`)) e.preventDefault(); });
    win.webContents.on('render-process-gone', () => setTimeout(() => win && !win.isDestroyed() && win.reload(), 1000));
    win.webContents.on('unresponsive', () => win.webContents.forcefullyCrashRenderer());
    win.on('closed', () => { win = null; });
    if (kiosk && awake === null) awake = powerSaveBlocker.start('prevent-display-sleep');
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
  app.on('will-quit', () => engine.stop());
  process.on('exit', () => engine.stop());
  process.on('uncaughtException', e => { console.error(e.message); engine.stop(); app.exit(1); });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    protocol.handle(SCHEME, request => {
      const file = normalize(join(WEB, decodeURIComponent(new URL(request.url).pathname)));
      if (!file.startsWith(WEB + sep)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
    session.defaultSession.setPermissionRequestHandler((_w, _p, done) => done(false));
    // The engine wants a login and its own origin. They are added here, so the page never holds the password.
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['ws://127.0.0.1/*', 'http://127.0.0.1/*'] }, (details, done) => {
      const info = engine.info;
      const headers = details.requestHeaders;
      if (info && new URL(details.url).port === String(info.port)) {
        headers.Authorization = 'Basic ' + Buffer.from(`${info.username}:${info.password}`).toString('base64');
        headers.Origin = `http://127.0.0.1:${info.port}`;
      }
      done({ requestHeaders: headers });
    });
    ipcMain.handle('sw:state', () => ({
      version: app.getVersion(),
      kiosk,
      engine: { ready: !!engine.child, url: engine.info?.url ?? null, installed: engine.available },
      cameras: loadConfig(configFile).config.cameras.length,
    }));
    engine.killLeftover();
    if (engine.available) await engine.start([]).catch(e => console.error(e.message));
    open();
  });
}
