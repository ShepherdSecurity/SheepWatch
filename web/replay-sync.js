// One clock for replaying several cameras together. It has no page or clock of its own: every call is given the
// time (`now`, ms) and what each picture shows, and it answers what each player should do.
// Recorded times are Unix seconds.

export const MAX_CAMERAS = 4;
export const TOO_MANY = `Replay can show up to ${MAX_CAMERAS} cameras at once. Take one out to add another.`;
export const START_WAIT = 5000;
export const CHECK_EVERY = 2000;
export const ASK_AGAIN = 10000; // a camera with no recording is asked again this often
export const NEAR = 0.25; // seconds off that are left alone
export const JUMP_OVER = 1; // seconds behind before the recording is opened again
export const WAIT_UP_TO = 10; // seconds ahead that are waited out instead of opening again
const LONGEST_LEAD = 10;

/** The speed that walks a picture `drift` seconds (ahead is positive) back to the clock, within 0.95 to 1.05. */
export const nudge = (drift, speed = 1) =>
  (Math.abs(drift) <= NEAR ? speed : speed * Math.min(1.05, Math.max(0.95, 1 - drift / 10)));

export class ReplayClock {
  cameras = new Map();

  constructor({ begin, end, now }) {
    Object.assign(this, { begin, end, playing: true, speed: 1 });
    this.seek(begin, now);
  }

  /** @returns {{ok:true} | {ok:false, message}} */
  add(id) {
    if (this.cameras.has(id)) return { ok: true };
    if (this.cameras.size >= MAX_CAMERAS) return { ok: false, message: TOO_MANY };
    this.cameras.set(id, { open: true });
    return { ok: true };
  }

  remove(id) { this.cameras.delete(id); }

  /** Where the clock is. It stands still while paused and while waiting for the pictures. */
  time(now) {
    const run = this.running && this.playing ? ((now - this.since) / 1000) * this.speed : 0;
    return Math.min(this.end, this.from + run);
  }

  /** Every camera opens at `to`, and they start together again. */
  seek(to, now) {
    this.from = Math.min(this.end, Math.max(this.begin, to));
    this.since = now;
    this.running = false;
    this.asked = now;
    for (const id of this.cameras.keys()) this.cameras.set(id, { open: true });
  }

  jump(by, now) { this.seek(this.time(now) + by, now); }

  pause(now) { this.freeze(now); this.playing = false; }
  play(now) { this.since = now; this.playing = true; }
  setSpeed(speed, now) {
    this.freeze(now);
    this.speed = speed;
    for (const camera of this.cameras.values()) camera.checked = undefined;
  }

  freeze(now) { this.from = this.time(now); this.since = now; }

  /**
   * @param pictures {[id]: {at?: number, none?: boolean}} `at` is the recorded time on screen, left out until the
   *   newest opening shows a picture; `none` means the recorder has nothing there.
   * @returns {{time, playing, cameras: {[id]: {do:'open'|'play'|'hold'|'wait', at?, rate?, label:string}}}}
   *   'open' asks the recorder for the recording from `at`; 'hold' keeps the picture still.
   */
  tick(now, pictures = {}) {
    const seen = id => pictures[id] ?? {};
    if (!this.running) {
      const ids = [...this.cameras.keys()];
      const has = ids.filter(id => seen(id).at !== undefined);
      const settled = ids.every(id => seen(id).at !== undefined || seen(id).none);
      const all = ids.length && settled;
      if (all || (has.length && now - this.asked >= START_WAIT)) { this.running = true; this.since = now; }
    }
    const time = this.time(now);
    const out = {};
    for (const [id, camera] of this.cameras) out[id] = this.steer(camera, seen(id), time, now);
    return { time, playing: this.playing && time < this.end, cameras: out };
  }

  steer(camera, { at, none }, time, now) {
    if (camera.open) return this.open(camera, time, now);
    if (none) {
      if (camera.none === undefined) Object.assign(camera, { none: now, opened: undefined });
      if (this.running && this.playing && time < this.end && now - camera.none >= ASK_AGAIN) return this.open(camera, time, now);
      return { do: 'wait', label: 'No recording here' };
    }
    camera.none = undefined;
    if (at === undefined) return { do: 'wait', label: 'Loading' };
    if (camera.opened !== undefined) {
      // How long this camera takes to show a picture: the next opening asks that far ahead.
      camera.lead = Math.min(LONGEST_LEAD, (now - camera.opened) / 1000);
      camera.opened = undefined;
      camera.checked = undefined;
    }
    if (!this.running || !this.playing || time >= this.end) return { do: 'hold', label: '' };
    const drift = at - time;
    if (camera.holding && drift > 0) return { do: 'hold', label: '' };
    if (camera.holding) Object.assign(camera, { holding: false, checked: undefined });
    if (camera.checked === undefined || now - camera.checked >= CHECK_EVERY) {
      camera.checked = now;
      if (drift < -JUMP_OVER || drift > WAIT_UP_TO) return this.open(camera, time, now);
      if (drift > JUMP_OVER) { camera.holding = true; return { do: 'hold', label: '' }; }
      camera.rate = nudge(drift, this.speed);
    }
    return { do: 'play', rate: camera.rate, label: '' };
  }

  open(camera, time, now) {
    const ahead = this.running && this.playing ? (camera.lead ?? 0) * this.speed : 0;
    Object.assign(camera, { open: false, none: undefined, holding: false, opened: now });
    return { do: 'open', at: Math.min(this.end, time + ahead), label: 'Loading' };
  }
}
