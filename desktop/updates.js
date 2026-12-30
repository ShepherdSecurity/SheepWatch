// Checks for a newer version, downloads it when asked, and installs it only after a yes. No Electron import:
// main.js passes electron-updater's autoUpdater in. It never downloads or restarts by itself.
export const CHECK_EVERY = 6 * 60 * 60 * 1000;

export function isNewer(found, current) {
  const parts = v => String(v).split('-')[0].split('.').map(n => Number(n) || 0);
  const a = parts(found), b = parts(current);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}

/** The release notes as a few plain lines, whatever shape they arrive in. */
export function plainNotes(notes) {
  const text = Array.isArray(notes) ? notes.map(n => n?.note ?? '').join('\n') : String(notes ?? '');
  return text
    .replace(/<\/(li|p|h\d)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39);/g, (_m, c) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[c])
    .split('\n').map(line => line.replace(/^\s*[-*•]\s*/, '').trim()).filter(Boolean).slice(0, 8);
}

/** @param updater electron-updater's autoUpdater, or null when run from source */
export function createUpdates({ updater, current, handBuilt = false, changed = () => {}, log = () => {}, now = Date.now }) {
  // newer: null, or the version waiting. step: idle | checking | downloading | ready | installing
  let step = 'idle', newer = null, notes = [], percent = 0, checkedAt = null, problem = null, checking = null, undo = null;
  const view = () => ({ current, supported: !!updater, handBuilt, step, newer, notes, percent, checkedAt, problem });
  const tell = () => changed(view());

  function installFailed() {
    step = 'ready';
    problem = "The update didn't start. SheepWatch is unchanged.";
    undo?.();
    undo = null;
    tell();
  }

  if (updater) {
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.on('download-progress', p => { if (step === 'downloading') { percent = Math.round(p?.percent || 0); tell(); } });
    updater.on('error', e => { log(`update: ${e?.message ?? e}`); if (step === 'installing') installFailed(); });
  }

  function check() {
    if (!updater || step === 'downloading' || step === 'ready' || step === 'installing') return Promise.resolve(view());
    checking ??= (async () => {
      step = 'checking';
      tell();
      try {
        const info = (await updater.checkForUpdates())?.updateInfo;
        if (!info?.version) throw new Error('no answer');
        newer = isNewer(info.version, current) ? info.version : null;
        notes = newer ? plainNotes(info.releaseNotes) : [];
        checkedAt = now();
        problem = null;
      } catch (e) {
        log(`update check failed: ${e?.message ?? e}`);
        problem = "Couldn't check";
      }
      step = 'idle';
      checking = null;
      tell();
      return view();
    })();
    return checking;
  }

  /** electron-updater refuses a file whose checksum doesn't match the release's. */
  async function download() {
    if (step !== 'idle' || !newer) return view();
    step = 'downloading';
    percent = 0;
    problem = null;
    tell();
    try {
      await updater.downloadUpdate();
      step = 'ready';
    } catch (e) {
      log(`update download failed: ${e?.message ?? e}`);
      step = 'idle';
      problem = "The download didn't work. SheepWatch is unchanged. Try again.";
    }
    tell();
    return view();
  }

  /** Only ever called after a yes. `before` gets the app ready to close; `failed` puts it back. */
  function install({ before = () => {}, failed = () => {} } = {}) {
    if (step !== 'ready') return false;
    step = 'installing';
    problem = null;
    undo = failed;
    tell();
    try {
      before();
      updater.quitAndInstall(true, true); // no installer windows; start again afterwards
    } catch (e) {
      log(`update install failed: ${e?.message ?? e}`);
      installFailed();
    }
    return step === 'installing';
  }

  return { view, check, download, install };
}
