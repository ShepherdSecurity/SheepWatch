// Setup → Check replay: plays a short stretch of one camera's recording and says how it went, so the
// recorder's replay address is proven before the replay screen is built on it.
import { el } from './dom.js';
import './tile.js'; // the video player element
import { pc } from './pc-lock.js';

export const clockText = seconds => new Date(seconds * 1000).toLocaleString('en-US', { hourCycle: 'h23', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** No names or addresses: it gets pasted into notes. */
export function replayReport({ back, begin, codec, first, width, height }) {
  return [
    'SheepWatch replay check',
    `Asked for: ${back} s back, starting ${clockText(begin)} (this PC's clock)`,
    `Recorder sends: ${codec}${width ? `, ${width}x${height}` : ''}`,
    first === null ? 'First picture: none' : `First picture after: ${first.toFixed(1)} s`,
    'Time printed on the first picture: ',
  ].join('\n');
}

export async function showReplayCheck(host, camera, back) {
  const found = await host.replayCheck(camera.id, back);
  if (!found.ok) throw new Error(found.message);
  const length = found.end - found.begin;
  const video = document.createElement('sw-video');
  Object.assign(video, { mode: 'mse', media: 'video', background: true });
  const status = el('p', { class: 'note', role: 'status' }, 'Waiting for the picture…');
  const report = el('textarea', { readOnly: true, rows: 6, 'aria-label': 'Result' });
  const result = { back, begin: found.begin, codec: found.codec, first: null };
  const write = () => { report.value = replayReport(result); };
  let over = false, unwatch = () => {};
  // The player starts a finished clip again by itself, so it's taken down when the stretch is done.
  const end = message => {
    if (over) return;
    over = true;
    unwatch();
    clearInterval(timer);
    video.endHold?.();
    clearTimeout(video.reconnectTID);
    if (video.video) { video.video.pause(); video.ondisconnect(); }
    host.replayStop();
    if (message) status.textContent = message;
  };
  video.onrefused = () => end('The recorder refused the password.');
  const asked = Date.now();
  let since = null;
  const timer = setInterval(() => {
    const v = video.video;
    if (v?.currentTime > 0 && result.first === null) {
      since = Date.now();
      result.first = (since - asked) / 1000;
      Object.assign(result, { width: v.videoWidth, height: v.videoHeight });
      status.textContent = `Playing. The time printed on the picture should start near ${clockText(found.begin)}.`;
      write();
    }
    if (since && Date.now() - since >= length * 1000) end('Done.');
    else if (!since && Date.now() - asked >= 20000) end(found.codec === 'H265' ? 'No picture. This PC may not show H.265.' : 'No picture after 20 s.');
  }, 250);
  const box = el('dialog', { class: 'replay-check', onclose: () => { end(); box.remove(); } },
    el('h2', {}, 'REPLAY check'), el('div', { class: 'picture-box' }, video), status, report,
    el('button', { type: 'button', onclick: () => { report.select(); document.execCommand('copy'); status.textContent = 'Copied.'; } }, 'Copy result'),
    el('button', { type: 'button', class: 'quiet', onclick: () => box.close() }, 'Close'));
  document.body.append(box);
  write();
  box.showModal();
  const stopped = 'Stopped: the PC was locked.';
  unwatch = pc.onChange(locked => { if (locked) end(stopped); });
  if (pc.locked) end(stopped);
  else video.src = found.ws;
}
