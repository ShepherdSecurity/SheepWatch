// The words on the version card, and the one rule of Update now: no restart without a yes.
export function ago(then, now = Date.now()) {
  const minutes = Math.floor((now - then) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'} ago`;
}

export function headline(u, now = Date.now()) {
  if (!u.supported) return u.handBuilt ? "This copy can't update itself" : 'Updates only work in the installed app.';
  if (u.step === 'checking') return 'Checking…';
  if (u.step === 'downloading') return `Downloading version ${u.newer}… ${u.percent}%. The cameras keep running.`;
  if (u.step === 'installing') return 'Restarting to update…';
  if (u.newer) return `Version ${u.newer} is ready`;
  if (u.problem) return u.problem;
  return u.checkedAt != null ? `Up to date, checked ${ago(u.checkedAt, now)}` : 'Not checked yet';
}

/** Downloads with the cameras still live, then asks before restarting. */
export async function updateNow(host, ask, viewId) {
  let u = await host.updateState();
  if (u.step !== 'ready') u = await host.updateDownload();
  if (u.step !== 'ready' || !ask(`Restart now to finish updating to version ${u.newer}? The cameras go off for about a minute.`)) return false;
  return host.updateInstall(viewId);
}
