// One camera picture: live video, or a drawn sample.
import { el } from './dom.js';
import { VideoRTC } from './player/video-rtc.js';
import { FreezeWatch, Retry, whyNoPicture, isRefusal, learnCodec, playingCodec } from './wall-logic.js';
import { holdUntilBuffered, ready } from './buffer.js';
import { decoders, health, unmeasured } from './health.js';
import { DropRuns } from './drop-runs.js';
import { pc } from './pc-lock.js';
import { Motion, boxLayer, history, onTick, readGrid } from './motion.js';

class Video extends VideoRTC {
  onopen() {
    const modes = super.onopen();
    this.ws.addEventListener('message', e => { if (typeof e.data !== 'string') this.ondatasize?.(e.data.byteLength); });
    this.onmessage.refused = msg => { if (isRefusal(msg)) this.onrefused?.(); };
    this.onmessage.why = msg => { if (msg.type === 'error') this.onwhy?.(String(msg.value)); };
    return modes;
  }

  // The player's own retry would reuse this video and flash black. A tile takes over instead, with a new one.
  onclose() {
    if (!this.onlost) return super.onclose();
    this.ws = null;
    this.onlost('connection closed');
    return false;
  }

  oninit() {
    super.oninit();
    this.video.controls = false;
    this.video.muted = true;
    this.runs = new DropRuns();
    this.runs.watch(this.video);
    this.endHold = holdUntilBuffered(this.video, { onStop: () => this.onstall?.() });
    this.video.addEventListener('error', () => this.onlost?.(this.video.error?.code === 3 ? 'decode error' : 'video error'));
  }
}
customElements.define('sw-video', Video);

const codecOf = (p, camera) => playingCodec(p?.mseCodecs) ?? camera.codec;

const canPlayH265 = !!window.MediaSource?.isTypeSupported('video/mp4; codecs="hvc1.1.6.L153.B0"');

function player(url, { onrefused, onlost, onwhy }, key, health, kept) {
  const p = new Video();
  Object.assign(p, { onrefused, onwhy, onlost: why => onlost(why, p) });
  health.begin(key);
  p.onstall = () => health.stop(key, Date.now());
  p.ondatasize = bytes => { p.hadData = true; health.data(key, bytes, Date.now()); };
  const moves = new Motion();
  p.onmotion = (unit, time) => {
    const cells = readGrid(unit);
    if (!cells) return;
    moves.add(time, cells);
    kept?.add(Date.now(), cells, moves); // whether or not boxes are on
    health.motion(key);
  };
  p.mode = 'mse';
  p.media = 'video';
  p.background = true;
  p.RECONNECT_TIMEOUT = 5000;
  return { node: p, moves, start: () => { p.src = url; }, stop: () => { p.onlost = () => {}; p.endHold?.(); p.boxes?.remove(); clearTimeout(p.reconnectTID); if (p.video) p.ondisconnect(); p.remove(); } };
}

/** Writes down what one player is showing right now. */
function measure(health, key, p, camera, frozen, unseen) {
  const v = p?.video;
  if (!v) return;
  const quality = v.getVideoPlaybackQuality?.();
  health.sample(key, {
    player: p, unseen, codec: codecOf(p, camera),
    width: v.videoWidth, height: v.videoHeight, frames: quality?.totalVideoFrames ?? 0, dropped: quality?.droppedVideoFrames ?? 0,
    behind: ready(v.buffered, v.currentTime).ahead, frozen,
    gap: p.runs?.take(), catching: !v.paused && v.playbackRate > 1,
    decoder: decoders.has(v.currentSrc) ? (decoders.get(v.currentSrc) ? 'Graphics card' : 'Processor') : null,
  }, Date.now());
}

/** The last frame as a picture of its own, so the player (and its decoder) can go without a black flash. */
function lastFrame(video) {
  if (!video?.videoWidth || !(video.currentTime > 0)) return null;
  const width = Math.min(1280, video.videoWidth);
  const canvas = el('canvas', { class: 'last-frame', width, height: Math.round((width * video.videoHeight) / video.videoWidth) });
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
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
 * @param opts.measured false for a second player of a picture that's already being measured
 * @param opts.covered () => true while something lies over this picture
 * @param opts.motionBoxes whether to draw red boxes around movement
 * @param opts.motionFallback () => grid to use while this stream has sent none of its own
 */
export function makeTile(camera, { url, delay = 0, quality = 's', onPlaying, refused = new Set(), onRefused, measured = true, covered = () => false, motionBoxes = true, motionFallback } = {}) {
  const picture = el('div', { class: 'picture' });
  const cover = el('div', { class: 'cover', hidden: true });
  const node = el('div', { class: 'tile' }, picture, cover, el('div', { class: 'name' }, camera.name));
  let live = null, watch = null, dead = false, seen = false;
  let timer = null, starter = null, stopRetry = () => {}, unwatch = () => {}, unticked = () => {};
  let moving = () => null; // the motion grid for what's on screen
  const key = `${camera.id}${quality}`;
  const record = measured ? health : unmeasured;

  if (camera.sample) {
    const canvas = el('canvas', { width: 320, height: 180 });
    const n = Number(camera.id.replace(/\D/g, ''));
    let t = 0;
    drawSample(canvas, n, t);
    picture.append(canvas);
    timer = setInterval(() => drawSample(canvas, n, ++t), 1000);
    starter = setTimeout(() => onPlaying?.(), delay);
  } else {
    const retry = new Retry();
    let still = null, pending = null, error = '', hadData = false, attempt = 0;
    const keep = () => { still = lastFrame(live?.node.video) ?? still; };
    const drop = () => { hadData ||= !!live?.node.hadData; live?.stop(); live = null; };
    const show = frozen => {
      const locked = refused.has(camera.recorderId);
      // An old frame is only ever shown greyed, with words over it.
      cover.hidden = !frozen && !locked && !still;
      cover.classList.toggle('over', !!still && !locked);
      if (locked) cover.textContent = 'The recorder refused the password. Type it again in Setup.';
      else if (frozen) cover.textContent = whyNoPicture(camera, canPlayH265, { quality, error, hadData: hadData || !!live?.node.hadData });
      else if (still) cover.textContent = 'Reconnecting';
    };
    // Only a picture that is live: no cover over it and no old frame.
    const isLive = () => !!live?.node.video && cover.hidden && !still && !pc.locked;
    moving = () => (isLive() ? live.moves.current(live.node.video.currentTime, Date.now()) : null);
    if (motionBoxes) {
      unticked = onTick(() => {
        if (!live?.node.video) return;
        const own = moving();
        const grid = own ?? (isLive() && !live.moves.seen ? motionFallback?.() ?? null : null);
        if (grid || live.node.boxes) (live.node.boxes ??= boxLayer(picture, live.node.video)).draw(grid);
      });
    }
    const connect = async () => {
      clearTimeout(pending);
      pending = null;
      const mine = ++attempt;
      keep();
      drop();
      picture.replaceChildren(...(still ? [still] : []));
      if (pc.locked || refused.has(camera.recorderId)) return;
      const address = await url(quality);
      if (dead || mine !== attempt) return;
      error = '';
      live = player(address, {
        onrefused: () => {
          // One refusal is enough: stop, so the recorder doesn't lock the account.
          refused.add(camera.recorderId);
          drop();
          still = null;
          picture.replaceChildren();
          show(true);
          onRefused?.(camera);
        },
        onwhy: text => { error = text; },
        onlost: (why, from) => {
          if (dead || from !== live?.node) return;
          record.lost(key, why, Date.now(), { codec: codecOf(from, camera), error: from.video?.error?.message });
          keep();
          drop();
          picture.replaceChildren(...(still ? [still] : []));
          show(watch.frozen);
          pending = setTimeout(connect, retry.next());
        },
      }, key, record, measured ? history(key) : null); // one player of each picture writes it down
      watch.restarted(Date.now());
      picture.prepend(live.node); // under the old frame until it moves
      live.start();
    };
    starter = setTimeout(() => {
      watch = new FreezeWatch(Date.now());
      connect();
      timer = setInterval(() => {
        if (pc.locked) return; // no retrying, freezing or health counting until unlock
        const position = live?.node.video?.currentTime ?? 0;
        if (position > 0 && !seen) { seen = true; onPlaying?.(); }
        const { frozen, reconnect } = watch.check(position, Date.now());
        if (position > 0 && !frozen) {
          retry.moving(Date.now());
          record.back(key, Date.now());
          still?.remove();
          still = null;
          const codec = quality === 's' && learnCodec(camera, live?.node.mseCodecs);
          if (codec) health.onCodec?.(camera.id, codec);
        }
        show(frozen);
        measure(record, key, live?.node, camera, frozen || refused.has(camera.recorderId),
          document.hidden || covered() || !!node.closest('.waiting, .full:not(.ready)'));
        if (reconnect && !pending && !refused.has(camera.recorderId)) {
          record.lost(key, 'no movement', Date.now());
          connect();
        }
      }, 500);
    }, delay);
    stopRetry = () => clearTimeout(pending);
    // Locked: nothing plays, and the last picture waits greyed. Unlocked: the same camera connects again.
    unwatch = pc.onChange(locked => {
      clearTimeout(pending);
      pending = null;
      attempt++; // a connection still being asked for is dropped
      if (locked) {
        keep();
        drop();
        picture.replaceChildren(...(still ? [still] : []));
        record.end(key, Date.now());
        show(false);
      } else if (watch) { // not started yet: the first connect is still to come
        watch = new FreezeWatch(Date.now());
        retry.tries = 0;
        show(false);
        pending = setTimeout(connect, delay);
      }
    });
  }
  return { node, camera, key, motion: () => moving(), stop() { dead = true; unticked(); unwatch(); record.end(key, Date.now()); clearTimeout(starter); clearInterval(timer); stopRetry(); live?.stop(); node.remove(); } };
}
