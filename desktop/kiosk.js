// What changes in kiosk mode, and what a second start of the app does.
export const isKiosk = argv => argv.includes('--kiosk');

export function windowOptions(kiosk, preload) {
  return {
    width: 1280, height: 800, minWidth: 640, minHeight: 400, show: false, title: 'SheepWatch', backgroundColor: '#06181b',
    autoHideMenuBar: true,
    ...(kiosk ? { kiosk: true, fullscreen: true, frame: false } : {}),
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: false, devTools: !kiosk },
  };
}

/** A second start brings the first copy to the front; starting the kiosk shortcut switches it to kiosk. */
export function secondStart(win, argv, setKiosk) {
  if (!win) return;
  if (isKiosk(argv)) setKiosk(true);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
