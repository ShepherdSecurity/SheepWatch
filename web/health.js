import { DecodeTrouble } from './wall-logic.js';

// What each picture has been doing lately, for Details, Camera health and the report. Readings stay after
// the live screen is left, so Setup can show them. The report never holds a name, address or password.
export const HEALTH_WINDOW = 5 * 60 * 1000;
const LONG_WAIT = 1000; // a gap in the data worth remembering
const MAX_FPS = 120; // more than any camera sends, so a bigger rise is a wrong reading
/** video address -> true when it's decoded on the graphics card. Filled by the app; empty in a browser. */
export const decoders = new Map();

export class Health {
  constructor() { this.records = new Map(); this.trouble = new DecodeTrouble(); this.onDecodeError = null; this.onCodec = null; this.live = new Set(); }

  record(key) {
    let r = this.records.get(key);
    if (!r) this.records.set(key, r = { lost: [], decoder: null, stops: [], waits: [], drops: [], rates: [], arrivals: [], gaps: [], player: null, unseen: false, fps: null, kbps: null, lastGap: 0, marks: [], lastData: null, bytes: 0, dropped: 0, at: null });
    return r;
  }

  /** A new player for this picture: its counters start from nothing. */
  begin(key) { this.live.add(key); Object.assign(this.record(key), { marks: [], gaps: [], player: null, unseen: false, fps: null, kbps: null, lastGap: 0, lastData: null, bytes: 0, dropped: 0 }); }

  /** The picture moves. */
  back(key, now) { this.trouble.back(key, now); }

  /** The picture has left the screen. */
  end(key, now) { this.live.delete(key); this.trouble.back(key, now); }

  /** What codec this camera's small picture was last seen playing. */
  codec(cameraId) { return this.records.get(`${cameraId}s`)?.codec; }

  stop(key, now) { this.record(key).stops.push(now); }

  /** This picture's stream sends the recorder's motion grid. */
  motion(key) { this.record(key).motion = true; }

  /** A connection given up on. @param why 'decode error', 'connection closed', 'no movement'… */
  lost(key, why, now, { codec, error } = {}) {
    this.record(key).lost.push([now, why]);
    if (why !== 'decode error') return;
    // The key is the camera's id and its quality letter.
    this.trouble.error(key, now);
    this.onDecodeError?.({ id: key.slice(0, -1), codec, error });
  }

  data(key, bytes, now) {
    const r = this.record(key);
    r.bytes += bytes;
    if (r.lastData !== null) r.gaps.push(now - r.lastData);
    if (r.lastData !== null && now - r.lastData >= LONG_WAIT) r.waits.push([now, (now - r.lastData) / 1000]);
    r.lastData = now;
  }

  /**
   * @param seen {player, codec, width, height, frames, dropped, behind, frozen, decoder, gap, catching, unseen};
   *   frames and dropped are the player's own totals, gap is the longest hole in the frames shown since the last
   *   sample, unseen means nobody can see the picture (covered, not faded in yet, or the window is away)
   */
  sample(key, seen, now) {
    const r = this.record(key);
    // Totals only mean something next to earlier ones from the same player, and only if they could be true.
    const other = r.player !== null && seen.player !== r.player;
    const last = r.marks.at(-1);
    const most = last ? MAX_FPS * ((now - last.now) / 1000 + 1) : Infinity;
    if (other || (last && (seen.frames - last.frames > most || seen.dropped - r.dropped > most))) {
      r.marks = [];
      r.dropped = seen.dropped;
    }
    r.player = seen.player ?? null;
    r.marks.push({ now, frames: seen.frames, bytes: r.bytes });
    while (r.marks.length > 2 && now - r.marks[1].now >= 4000) r.marks.shift();
    const first = r.marks[0], seconds = (now - first.now) / 1000;
    r.fps = seconds > 0 ? Math.max(0, (seen.frames - first.frames) / seconds) : r.fps; // one mark is no rate: keep the last one
    r.kbps = seconds > 0 ? (r.bytes - first.bytes) * 8 / 1000 / seconds : r.kbps;
    // The browser counts frames of a picture nobody can see as dropped, and reports some of them a sample late.
    const lost = seen.unseen || r.unseen ? 0 : seen.dropped - r.dropped;
    r.unseen = !!seen.unseen;
    // A hole only counts when the browser says it dropped frames; its count can come one sample late.
    if (lost > 0) r.drops.push([now, lost, seen.gap === undefined ? null : Math.max(1, Math.min(lost, Math.max(seen.gap, r.lastGap)))]);
    r.lastGap = seen.gap ?? 0;
    r.rates.push([now, !!seen.catching]);
    if (r.gaps.length) r.arrivals.push([now, r.gaps]);
    r.gaps = [];
    r.dropped = seen.dropped;
    if (seen.decoder) r.decoder = seen.decoder;
    Object.assign(r, { codec: seen.codec, width: seen.width, height: seen.height, behind: seen.behind, frozen: seen.frozen, at: now });
    for (const list of [r.stops, r.waits, r.drops, r.lost, r.rates, r.arrivals]) while (list.length && (list[0][0] ?? list[0]) <= now - HEALTH_WINDOW) list.shift();
  }

  /** The last five minutes up to the last time this picture was on screen, or null if it never was. */
  read(key) {
    const r = this.records.get(key);
    if (!r || r.at === null) return null;
    const from = r.at - HEALTH_WINDOW;
    const lost = r.lost.filter(([t]) => t > from);
    const reasons = new Map();
    for (const [, why] of lost) reasons.set(why, (reasons.get(why) ?? 0) + 1);
    const rates = r.rates.filter(([t]) => t > from);
    const drops = r.drops.filter(([t]) => t > from);
    const gaps = r.arrivals.filter(([t]) => t > from).flatMap(([, list]) => list).sort((a, b) => a - b);
    const at = share => gaps[Math.floor((gaps.length - 1) * share)];
    // The big picture can use the small stream's boxes.
    const small = this.records.get(`${key.slice(0, -1)}s`);
    return {
      motion: !!(r.motion && r.codec !== 'H264') || !!(small?.motion && small.codec !== 'H264'),
      decoder: r.decoder, decodeErrors: reasons.get('decode error') ?? 0, reconnects: lost.length,
      reasons: [...reasons].map(([why, n]) => `${why} ${n}`).join(', '),
      codec: r.codec, width: r.width, height: r.height, fps: r.fps, kbps: r.kbps, behind: r.behind, frozen: r.frozen, at: r.at,
      stops: r.stops.filter(t => t > from).length,
      longestWait: r.waits.reduce((m, [t, s]) => (t > from ? Math.max(m, s) : m), 0),
      dropped: drops.reduce((n, [, d]) => n + d, 0),
      longestRun: drops.some(([, , run]) => run === null) ? null : drops.reduce((m, [, , run]) => Math.max(m, run), 0),
      catching: rates.length ? rates.filter(([, on]) => on).length / rates.length : null,
      arrival: gaps.length ? at(0.95) : null,
    };
  }
}

export const health = new Health();

/** For a second player of a picture that's already being measured: it writes nothing down. */
export const unmeasured = { begin() {}, data() {}, stop() {}, motion() {}, lost() {}, sample() {}, back() {}, end() {} };

const show = (n, digits = 0) => (Number.isFinite(n) ? n.toFixed(digits) : '?');

export function describeReading(r) {
  if (!r) return [['Picture', 'Not on screen yet']];
  return [
    ['Picture', r.frozen ? 'No picture right now' : 'Live'],
    ['Codec', r.codec || '?'],
    ['Motion boxes', r.motion ? 'Yes' : r.codec === 'H264' ? 'Needs H.265' : "This camera doesn't send them"],
    ['Size', r.width ? `${r.width} x ${r.height}` : '?'],
    ['Frames per second', show(r.fps)],
    ['Data rate', Number.isFinite(r.kbps) ? `${show(r.kbps)} kbit/s` : '?'],
    ['Behind live', `${show(r.behind, 1)} s`],
    ['Stops, last 5 minutes', String(r.stops)],
    ['Longest wait for data', r.longestWait ? `${show(r.longestWait, 1)} s` : 'under 1 s'],
    ['Dropped frames, last 5 minutes', String(r.dropped)],
    ['Longest run of dropped frames, last 5 minutes', r.longestRun === null ? '?' : r.longestRun === 1 ? '1 (one at a time)' : String(r.longestRun)],
    ['Time spent catching up, last 5 minutes', Number.isFinite(r.catching) ? `${show(r.catching * 100)}%` : '?'],
    ['Uneven arrival', Number.isFinite(r.arrival) ? `1 in 20 pieces of video comes more than ${show(r.arrival)} ms after the one before` : '?'],
    ['Decode errors, last 5 minutes', String(r.decodeErrors)],
    ['Reconnects, last 5 minutes', r.reconnects ? `${r.reconnects} (${r.reasons})` : '0'],
    ['Decoded by', r.decoder ?? '?'],
  ];
}

// Worst first: no picture, then stops and reconnects, then frames dropped in a row (they can be seen), then
// long waits, and single dropped frames last.
const score = r => (r ? [r.frozen ? 1 : 0, r.stops + r.reconnects, r.longestRun > 1 ? r.longestRun : 0, r.longestWait, r.dropped] : [-1]);
const worse = (a, b) => { const x = score(a), y = score(b); const i = x.findIndex((n, k) => n !== y[k]); return i < 0 ? 0 : (y[i] ?? 0) - x[i]; };
/** Cameras with their readings, worst first; ones never on screen go last. */
export function worstFirst(cameras, h = health) {
  return cameras.map((camera, i) => ({ camera, number: i + 1, reading: h.read(`${camera.id}s`) }))
    .sort((a, b) => worse(a.reading, b.reading) || a.number - b.number);
}

/** Text to paste into a bug report. Cameras and recorders go by number, never by name or address. */
export function report({ cameras, recorders = [], version = '', graphicsLog = [] }, h = health) {
  const lines = [`SheepWatch ${version} camera health, ${cameras.length} cameras, worst first`.replace('  ', ' '),
    'Camera numbers are the order in Setup > Camera names, order and size.'];
  for (const { camera, number, reading } of worstFirst(cameras, h)) {
    const n = recorders.findIndex(r => r.id === camera.recorderId);
    const where = [n >= 0 && `recorder ${n + 1}`, recorders[n]?.brand, Number.isInteger(camera.channel) && `channel ${camera.channel}`].filter(Boolean).join(' ');
    lines.push(`Camera ${number}${where ? ` (${where})` : ''}: ${describeReading(reading).map(([k, v]) => `${k} ${v}`).join('; ')}`);
  }
  if (graphicsLog.length) lines.push('Graphics and decode errors (cam # is the camera number above):', ...graphicsLog);
  return lines.join('\n');
}
