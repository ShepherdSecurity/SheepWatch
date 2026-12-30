// One camera picture: live video, or a drawn sample.
import { el } from './dom.js';
import { VideoRTC } from './player/video-rtc.js';
import { FreezeWatch, whyNoPicture, isRefusal } from './wall-logic.js';
import { holdUntilBuffered, ready } from './buffer.js';
import { health } from './health.js';

class Video extends VideoRTC {
  onopen() {
    const modes = super.onopen();
    this.ws.addEventListener('message', e => { if (typeof e.data !== 'string') this.ondatasize?.(e.data.byteLength); });
    this.onmessage.refused = msg => { if (isRefusal(msg)) this.onrefused?.(); };
    return modes;
  }

  oninit() {
    super.oninit();
    this.video.controls = false;
    this.video.muted = true;
    this.endHold = holdUntilBuffered(this.video, { onStop: () => this.onstall?.() });
  }
}
customElements.define('sw-video', Video);

const canPlayH265 = !!window.MediaSource?.isTypeSupported('video/mp4; codecs="hvc1.1.6.L153.B0"');

function player(url, onrefused, key) {
  const p = new Video();
  p.onrefused = onrefused;
  health.begin(key);
  p.onstall = () => health.stop(key, Date.now());
  p.ondatasize = bytes => health.data(key, bytes, Date.now());
  p.mode = 'mse';
  p.media = 'video';
  p.background = true;
  p.RECONNECT_TIMEOUT = 5000;
  return { node: p, start: () => { p.src = url; }, stop: () => { p.endHold?.(); clearTimeout(p.reconnectTID); if (p.video) p.ondisconnect(); p.remove(); } };
}

/** Writes down what one player is showing right now. */
function measure(key, p, camera, frozen) {
  const v = p?.video;
  if (!v) return;
  const quality = v.getVideoPlaybackQuality?.();
  const codecs = p.mseCodecs ?? '';
  health.sample(key, {
    codec: codecs.includes('hvc1') ? 'H265' : codecs.includes('avc1') ? 'H264' : camera.codec,
    width: v.videoWidth, height: v.videoHeight, frames: quality?.totalVideoFrames ?? 0, dropped: quality?.droppedVideoFrames ?? 0,
    behind: ready(v.buffered, v.currentTime).ahead, frozen,
  }, Date.now());
}

function drawSample(canvas, n, t) {
  const g = canvas.getContext('2d');
  g.fillStyle = `hsl(${(n * 47) % 360} 22% 24%)`; g.fillRect(0, 0, 320, 180);
  g.fillStyle = `hsl(${(n * 47) % 360} 22% 34%)`; g.fillRect(0, 120, 320, 60);
  g.fillStyle = '#F0E6D5'; g.font = '40px sans-serif'; g.textAlign = 'center'; g.fillText(`Sample ${n}`, 160, 90);
  g.fillRect((t * 20 + n * 37) % 340 - 20, 130, 14, 30);
}

/**
 * @param camera  {id, name, codec, sample}
 * @param opts.url  async (quality 's'|'f') => address of that stream
 * @param opts.delay ms before connecting, so a full page doesn't hit the recorder at once
 */
export function makeTile(camera, { url, delay = 0, quality = 's', onPlaying, refused = new Set(), onRefused } = {}) {
  const picture = el('div', { class: 'picture' });
  const cover = el('div', { class: 'cover', hidden: true });
  const node = el('div', { class: 'tile' }, picture, cover, el('div', { class: 'name' }, camera.name));
  let live = null, watch = null, dead = false, seen = false;
  let timer = null, starter = null;
  const key = `${camera.id}${quality}`;

  if (camera.sample) {
    const canvas = el('canvas', { width: 320, height: 180 });
    const n = Number(camera.id.replace(/\D/g, ''));
    let t = 0;
    drawSample(canvas, n, t);
    picture.append(canvas);
    timer = setInterval(() => drawSample(canvas, n, ++t), 1000);
    starter = setTimeout(() => onPlaying?.(), delay);
  } else {
    const connect = async () => {
      live?.stop();
      if (refused.has(camera.recorderId)) return;
      const address = await url(quality);
      if (dead) return;
      live = player(address, () => {
        // One refusal is enough: stop, so the recorder doesn't lock the account.
        refused.add(camera.recorderId);
        live.stop();
        onRefused?.(camera);
      }, key);
      picture.replaceChildren(live.node);
      live.start();
    };
    starter = setTimeout(() => {
      connect();
      watch = new FreezeWatch(Date.now());
      timer = setInterval(() => {
        const position = live?.node.video?.currentTime ?? 0;
        if (position > 0 && !seen) { seen = true; onPlaying?.(); }
        const { frozen, reconnect } = watch.check(position, Date.now());
        const locked = refused.has(camera.recorderId);
        cover.hidden = !frozen && !locked;
        if (locked) cover.textContent = 'The recorder refused the password. Type it again in Setup.';
        else if (frozen) cover.textContent = whyNoPicture(camera, canPlayH265);
        measure(key, live?.node, camera, frozen || locked);
        if (reconnect && !locked) connect();
      }, 500);
    }, delay);
  }
  return { node, camera, key, stop() { dead = true; clearTimeout(starter); clearInterval(timer); live?.stop(); node.remove(); } };
}
