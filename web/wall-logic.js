// The rules of the live screen, with no page or clock of their own so they can be tested.
export const SPEEDS = [10, 15, 20, 30, 60];
export const PRELOAD_SECONDS = 6;
export const FROZEN_AFTER = 8000;
export const RETRY_EVERY = 15000;

/** perPage 0 means all. Returns the new perPage after − or +. */
export function step(perPage, total, by) {
  if (!total) return 0;
  const shown = perPage > 0 ? Math.min(perPage, total) : total;
  const next = Math.max(1, Math.min(total, shown + by));
  return next === total ? 0 : next;
}

export const wrap = (i, n) => (n ? ((i % n) + n) % n : 0);

/** Turns pages by itself; the next page is asked to connect early so there's no black flash. */
export class Rotation {
  constructor({ preload, show, timers = globalThis }) {
    Object.assign(this, { preload, show, timers });
    this.pages = 1; this.index = 0; this.seconds = 15; this.playing = true; this.held = false; this.ids = [];
  }

  set({ pages = this.pages, seconds = this.seconds, index = this.index, playing = this.playing }) {
    Object.assign(this, { pages: Math.max(1, pages), seconds, playing });
    this.index = wrap(index, this.pages);
    this.arm();
  }

  go(by) {
    this.index = wrap(this.index + by, this.pages);
    this.show(this.index);
    this.arm();
  }

  /** Pages stay put while held, whatever else changes. Playing or paused stays as it was. */
  hold(held) {
    this.held = held;
    this.arm();
  }

  stop() {
    for (const id of this.ids) this.timers.clearTimeout(id);
    this.ids = [];
  }

  arm() {
    this.stop();
    if (this.held || !this.playing || this.pages < 2) return;
    this.ids = [
      this.timers.setTimeout(() => this.preload(wrap(this.index + 1, this.pages)), (this.seconds - PRELOAD_SECONDS) * 1000),
      this.timers.setTimeout(() => this.go(1), this.seconds * 1000),
    ];
  }
}

/** A frozen picture must never look live: 8 s without movement covers it, and it reconnects every 15 s. */
export class FreezeWatch {
  constructor(now) { this.moved = now; this.tried = now; this.last = null; this.frozen = false; }

  /** A new connection: its position counts from the start, and it gets the full wait before another try. */
  restarted(now) { this.tried = now; this.last = null; }

  /** @param position how far the video has played. Returns {frozen, reconnect}. */
  check(position, now) {
    if (position > 0 && position !== this.last) { this.last = position; this.moved = now; this.frozen = false; }
    else if (now - this.moved >= FROZEN_AFTER) this.frozen = true;
    const reconnect = this.frozen && now - this.tried >= RETRY_EVERY;
    if (reconnect) { this.tried = now; this.last = null; }
    return { frozen: this.frozen, reconnect };
  }
}

/** @param seen {quality 's'|'f', error: what the engine said, hadData: did any video ever arrive} */
export function whyNoPicture(camera, canPlayH265, { quality = 's', error = '', hadData = true } = {}) {
  if ((camera.codec === 'H265' && !canPlayH265) || /codecs not matched.*(h265|hevc)/i.test(error)) {
    return "No picture: this PC can't show H.265. Set this camera's sub-stream to H.264 in the recorder.";
  }
  if (quality === 's' && /\b(404|453|454)\b|not found|DESCRIBE|no media|codecs not matched/i.test(error)) {
    return 'No small picture: the sub-stream may be turned off in the recorder. Trying again';
  }
  return error || !hadData ? 'No picture: no data from the camera, trying again' : 'No picture, trying again';
}

export const RETRY_STEPS = [0, 2000, 5000, 15000];
export const HEALTHY_AFTER = 30000;

/** How long to wait before connecting again: at once, then 2, 5 and 15 s. A picture that fails again soon
 *  after coming back keeps climbing, so a bad stream never restarts in a tight loop. */
export class Retry {
  tries = 0;
  since = null;
  next() { this.since = null; return RETRY_STEPS[Math.min(this.tries++, RETRY_STEPS.length - 1)]; }
  moving(now) {
    this.since ??= now;
    if (now - this.since >= HEALTHY_AFTER) this.tries = 0;
  }
}

export const SHORT_TROUBLE = 10000;
export const FINE_AGAIN = 120000;
const HOUR = 60 * 60 * 1000;

/** When to say the graphics card is in trouble: decode errors on 2 or more cameras within a minute, and they
 *  aren't all back within 10 s, or it's the third time in an hour. The message goes away once every camera
 *  on screen has been fine for 2 minutes. Keys are a camera id and its quality letter. */
export class DecodeTrouble {
  recent = new Map(); // camera id -> last decode error, for "2 cameras within a minute"
  down = new Set();   // pictures that had one and haven't moved since
  seen = new Map();   // camera id -> last decode error, the cameras the message lists
  since = null;       // when the trouble going on now started
  times = [];         // when each one started, in the last hour
  quiet = null;       // since when everything on screen has been fine
  shown = false;

  error(key, now) {
    const id = key.slice(0, -1);
    this.down.add(key);
    this.recent.set(id, now);
    this.seen.set(id, now);
    this.quiet = null;
    for (const [other, at] of this.recent) if (now - at >= 60000) this.recent.delete(other);
    if (this.since !== null || this.recent.size < 2) return;
    this.since = now;
    this.times = [...this.times.filter(t => now - t < HOUR), now];
    if (this.times.length >= 3) this.shown = true;
  }

  /** The picture moves again, or has left the screen. */
  back(key, now) {
    if (!this.down.delete(key) || this.down.size || this.since === null) return;
    if (now - this.since >= SHORT_TROUBLE) this.shown = true;
    this.since = null;
    this.recent.clear();
  }

  /** @param watching whether pictures are on screen; unwatched time doesn't count as fine. Returns `shown`. */
  tick(now, watching = true) {
    if (this.since !== null && now - this.since >= SHORT_TROUBLE) this.shown = true;
    if (!watching || this.down.size) this.quiet = null;
    else this.quiet ??= now;
    if (this.shown && this.quiet !== null && now - this.quiet >= FINE_AGAIN) { this.shown = false; this.seen.clear(); this.times = []; }
    if (!this.shown && this.since === null) for (const [id, at] of this.seen) if (now - at >= HOUR) this.seen.delete(id);
    return this.shown;
  }

  cameraIds() { return [...this.seen.keys()]; }
}

export const H265_ADVICE = "The graphics card had trouble with H.265. Setting these cameras' sub stream to H.264 in the recorder usually fixes this. Recording isn't affected.";
export const H265_NO_PROCESSOR = "These cameras use H.265, which needs the graphics card. Set their sub stream to H.264 in the recorder to use the processor.";

/** The codec the engine said it is sending, or undefined when it hasn't said. */
export const playingCodec = (codecs = '') => (/hvc1|hev1/.test(codecs) ? 'H265' : codecs.includes('avc1') ? 'H264' : undefined);

/** A recorder can be changed after a camera was added. Takes the codec its small picture really plays.
 *  @returns the new codec when it changed and should be saved, else null */
export function learnCodec(camera, codecs) {
  const codec = playingCodec(codecs);
  if (!codec || codec === camera.codec) return null;
  camera.codec = codec;
  return codec;
}

/** Cameras whose small picture is H.265: what was last seen playing, else what is saved. */
export const h265Cameras = (cameras, seen = () => undefined) => cameras.filter(c => (seen(c) || c.codec) === 'H265');

/** What the message says, or null when there's nothing to say.
 *  @returns {{text, names, offer}} offer: whether to offer Processor only */
export function troubleAdvice({ cameras, ids, decoding, seen }) {
  const h265 = h265Cameras(cameras, seen);
  const troubled = cameras.filter(c => ids.includes(c.id));
  const bad = troubled.filter(c => h265.includes(c));
  if (bad.length) return { text: H265_ADVICE, names: bad.map(c => c.name), offer: false };
  if (!troubled.length) return null;
  // Processor only would blank every H.265 camera, so with any on screen it's never offered.
  const offer = !h265.length && decoding === 'auto';
  return { text: offer ? 'Several cameras had video errors. SheepWatch can restart and use the processor instead.' : 'Several cameras had video errors.', names: troubled.map(c => c.name), offer };
}

export const sampleCameras = (n = 39) => Array.from({ length: n }, (_, i) => ({ id: `sample${i + 1}`, name: `Sample camera ${i + 1}`, sample: true, big: false }));

/** The cameras a view shows, in the saved order. "All cameras" (null) is everyone. */
export function viewCameras(cameras, view) {
  const picked = view ? cameras.filter(c => view.cameras.includes(c.id)) : cameras;
  return picked.length ? picked : cameras;
}

export const isRefusal = message => message?.type === 'error' && /wrong user\/pass|user\/pass not provided|401/i.test(message.value);
