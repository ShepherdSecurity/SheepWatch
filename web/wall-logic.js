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
    this.pages = 1; this.index = 0; this.seconds = 15; this.playing = true; this.ids = [];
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

  stop() {
    for (const id of this.ids) this.timers.clearTimeout(id);
    this.ids = [];
  }

  arm() {
    this.stop();
    if (!this.playing || this.pages < 2) return;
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

/** Decode errors on 2 or more cameras within a minute point at the graphics card. Says so once. */
export class DecodeWatch {
  errors = new Map();
  said = false;
  add(cameraId, now) {
    this.errors.set(cameraId, now);
    for (const [id, at] of this.errors) if (now - at >= 60000) this.errors.delete(id);
    if (this.said || this.errors.size < 2) return false;
    this.said = true;
    return true;
  }
}

export const sampleCameras = (n = 39) => Array.from({ length: n }, (_, i) => ({ id: `sample${i + 1}`, name: `Sample camera ${i + 1}`, sample: true, big: false }));

/** The cameras a view shows, in the saved order. "All cameras" (null) is everyone. */
export function viewCameras(cameras, view) {
  const picked = view ? cameras.filter(c => view.cameras.includes(c.id)) : cameras;
  return picked.length ? picked : cameras;
}

export const isRefusal = message => message?.type === 'error' && /wrong user\/pass|user\/pass not provided|401/i.test(message.value);
