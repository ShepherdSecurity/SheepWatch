// Adding, changing and removing recorders and cameras. Passwords are saved sealed and never handed to the page.
import { randomUUID } from 'node:crypto';
import { brandById } from './brands.js';
import { describe as rtspDescribe } from './rtsp.js';
import { makePin } from './pin.js';
import { cleanAddress, cleanHost, recorderAddress, streamAddress } from './addresses.js';
import { loadConfig, saveConfig } from './config-store.js';
import { DECODING, NO_PROCESSOR, decodingFor, usesH265 } from './decoding.js';
import { applyArrangement } from '../web/arrange.js';
import { askReplay, replaySpan, WHY } from './replay.js';
import { seal, unseal } from './secrets.js';
import { scan as realScan } from './scan.js';

const SPEEDS = [10, 15, 20, 30, 60];
const safeId = v => typeof v === 'string' && /^[A-Za-z0-9]{1,32}$/.test(v);
const count = v => (Number.isInteger(v) && v >= 0 ? v : 0);
const speed = v => (SPEEDS.includes(v) ? v : 15);
const id = () => randomUUID().replace(/-/g, '').slice(0, 12);
const name = (text, fallback) => String(text ?? '').trim().slice(0, 60) || fallback;
const port = value => {
  const n = Number(value || 554);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error('The port is a number, usually 554.');
  return n;
};

export class Recorders {
  constructor({ file, safeStorage, scan = realScan, describe = rtspDescribe, changed = async () => {} }) {
    Object.assign(this, { file, safeStorage, scan, describe, changed });
    this.pending = new Map();
  }

  load() { return loadConfig(this.file).config; }

  async save(config) {
    saveConfig(this.file, config);
    await this.changed();
  }

  /** Everything that must never be written to the log: names, addresses, logins. */
  privateWords() {
    const c = this.load();
    const words = c.cameras.flatMap(cam => [cam.name, ...[cam.full, cam.small].map(u => { try { return new URL(u).hostname; } catch { return ''; } })]);
    for (const r of c.recorders) {
      words.push(r.name, r.host, r.user);
      if (r.sealed) try { const p = unseal(this.safeStorage, r.sealed); words.push(p, encodeURIComponent(p)); } catch { /* sealed on another PC */ }
    }
    return words.filter(Boolean);
  }

  /** How many on screen, how fast pages turn and which view. Cameras don't change, so the engine keeps running. */
  prefs({ viewId = null, perPage, seconds } = {}) {
    const config = this.load();
    const view = config.views.find(v => v.id === viewId);
    const target = view ?? config;
    if (Number.isInteger(perPage) && perPage >= 0) target.perPage = perPage;
    if (SPEEDS.includes(seconds)) target.seconds = seconds;
    config.viewId = view?.id ?? null;
    saveConfig(this.file, config);
  }

  /** What the page may see: no passwords, sealed or not, and no PIN hash. */
  view() {
    const c = this.load();
    return {
      recorders: c.recorders.map(({ sealed, ...r }) => ({ ...r, canReplay: !!brandById(r.brand)?.replay })),
      cameras: c.cameras.map(({ full, small, ...cam }) => cam),
      views: c.views,
      viewId: c.viewId,
      perPage: c.perPage,
      seconds: c.seconds,
      pinSet: !!c.pin,
      decoding: decodingFor(c),
      motionBoxes: c.motionBoxes !== false,
    };
  }

  renameCamera(cameraId, text) {
    const config = this.load();
    const cam = config.cameras.find(c => c.id === cameraId);
    if (!cam) return;
    cam.name = name(text, cam.name);
    saveConfig(this.file, config);
  }

  setLarger(cameraId, on) {
    const config = this.load();
    const cam = config.cameras.find(c => c.id === cameraId);
    if (!cam) return;
    cam.big = !!on;
    saveConfig(this.file, config);
  }

  /** What a camera's small picture was seen playing. Returns true when that changed what was saved. */
  setCodec(cameraId, codec) {
    if (codec !== 'H264' && codec !== 'H265') return false;
    const config = this.load();
    const cam = config.cameras.find(c => c.id === cameraId);
    if (!cam || cam.codec === codec) return false;
    cam.codec = codec;
    saveConfig(this.file, config);
    return true;
  }

  /** Puts a camera at a new place in the order. */
  moveCamera(cameraId, to) {
    const config = this.load();
    const from = config.cameras.findIndex(c => c.id === cameraId);
    if (from < 0 || !Number.isInteger(to)) return;
    const [cam] = config.cameras.splice(from, 1);
    config.cameras.splice(Math.max(0, Math.min(to, config.cameras.length)), 0, cam);
    saveConfig(this.file, config);
  }

  /** Saves where cameras sit on the live screen for one view, or for "All cameras" (null). */
  arrange(viewId, layout) {
    const config = this.load();
    if (!Array.isArray(layout?.order) || !Array.isArray(layout.large)) return;
    applyArrangement(config, viewId, layout);
    saveConfig(this.file, config);
  }

  saveView(form) {
    const config = this.load();
    const cameras = config.cameras.filter(c => form.cameras?.includes(c.id)).map(c => c.id);
    if (!String(form.name ?? '').trim()) throw new Error('Give the view a name.');
    if (!cameras.length) throw new Error('Tick at least one camera.');
    const view = { id: config.views.some(v => v.id === form.id) ? form.id : id(), name: name(form.name), cameras, perPage: count(Number(form.perPage)), seconds: speed(Number(form.seconds)) };
    const at = config.views.findIndex(v => v.id === view.id);
    if (config.views[at]?.layout) view.layout = config.views[at].layout;
    if (at < 0) config.views.push(view); else config.views[at] = view;
    saveConfig(this.file, config);
    return view.id;
  }

  removeView(viewId) {
    const config = this.load();
    config.views = config.views.filter(v => v.id !== viewId);
    if (config.viewId === viewId) config.viewId = null;
    saveConfig(this.file, config);
  }

  startOn(viewId) {
    const config = this.load();
    config.viewId = config.views.some(v => v.id === viewId) ? viewId : null;
    saveConfig(this.file, config);
  }

  /** Saved for this PC only. Returns true when it changed, so the app can restart. */
  setDecoding(value) {
    if (!DECODING.includes(value)) throw new Error('Unknown video decoding setting.');
    const config = this.load();
    if (value === 'processor' && usesH265(config)) throw new Error(NO_PROCESSOR);
    if (config.decoding === value) return false;
    config.decoding = value;
    saveConfig(this.file, config);
    return true;
  }

  setMotionBoxes(on) {
    const config = this.load();
    config.motionBoxes = !!on;
    saveConfig(this.file, config);
  }

  /** An empty PIN turns it off. */
  setPin(pin) {
    const config = this.load();
    config.pin = pin ? makePin(pin) : null;
    saveConfig(this.file, config);
  }

  /** Settings for another PC. Never passwords, sealed or not, and not the PIN. */
  exportData() {
    const c = this.load();
    return { sheepwatch: 1, recorders: c.recorders.map(({ sealed, needsPassword, ...r }) => r), cameras: c.cameras, views: c.views, viewId: c.viewId, perPage: c.perPage, seconds: c.seconds, motionBoxes: c.motionBoxes !== false };
  }

  /** Replaces the cameras and views with a backup's. The file isn't trusted: every address is checked again. */
  async importData(data) {
    if (data?.sheepwatch !== 1 || !Array.isArray(data.recorders) || !Array.isArray(data.cameras) || !Array.isArray(data.views)) throw new Error("That isn't a SheepWatch backup file.");
    const recorders = data.recorders.map(r => {
      if (!safeId(r?.id)) throw new Error('The backup file is damaged.');
      const user = String(r.user ?? '').slice(0, 100);
      const base = { id: r.id, name: name(r.name, 'Recorder'), user, sealed: '', needsPassword: !!user };
      if (r.kind !== 'recorder') return { ...base, kind: 'address' };
      if (!brandById(r.brand)) throw new Error('The backup file has a brand this version does not know.');
      return { ...base, kind: 'recorder', brand: r.brand, host: cleanHost(r.host), port: port(r.port) };
    });
    const cameras = data.cameras.map(c => {
      const r = recorders.find(x => x.id === c?.recorderId);
      if (!safeId(c?.id) || !r) throw new Error('The backup file is damaged.');
      const cam = { id: c.id, recorderId: r.id, name: name(c.name, 'Camera'), big: !!c.big };
      if (r.kind !== 'recorder') return { ...cam, ...(['H264', 'H265'].includes(c.codec) && { codec: c.codec }), full: cleanAddress(c.full).address, small: cleanAddress(c.small).address };
      const channel = Number(c.channel);
      if (!Number.isInteger(channel) || channel < 1 || channel > 999) throw new Error('The backup file is damaged.');
      const brand = brandById(r.brand);
      return { ...cam, channel, codec: c.codec === 'H265' ? 'H265' : 'H264', full: recorderAddress(r, brand.full(channel)), small: recorderAddress(r, brand.small(channel)) };
    });
    const known = new Set(cameras.map(c => c.id));
    const views = data.views.filter(v => safeId(v?.id) && Array.isArray(v.cameras))
      .map(v => {
        const view = { id: v.id, name: name(v.name, 'View'), cameras: v.cameras.filter(c => known.has(c)), perPage: count(v.perPage), seconds: speed(v.seconds) };
        const kept = list => (Array.isArray(list) ? list.filter(c => known.has(c)) : []);
        if (v.layout) view.layout = { order: kept(v.layout.order), large: kept(v.layout.large) };
        return view;
      });
    const config = this.load();
    Object.assign(config, { recorders, cameras, views, viewId: views.some(v => v.id === data.viewId) ? data.viewId : null, perPage: count(data.perPage), seconds: speed(data.seconds), motionBoxes: data.motionBoxes !== false });
    await this.save(config);
    return cameras.length;
  }

  /** The recorder turned the password down: stop using it until it's typed again, so the account doesn't lock. */
  async markRefused(cameraId) {
    const config = this.load();
    const cam = config.cameras.find(c => c.id === cameraId);
    const r = config.recorders.find(x => x.id === cam?.recorderId);
    if (!r || r.needsPassword) return;
    r.needsPassword = true;
    await this.save(config);
  }

  /** Finds one camera's recording from `secondsBack` ago. The url it returns holds the password. */
  async replay(cameraId, secondsBack, now = Date.now()) {
    const config = this.load();
    const cam = config.cameras.find(c => c.id === cameraId);
    const r = config.recorders.find(x => x.id === cam?.recorderId);
    const brand = r && brandById(r.brand);
    if (!brand?.replay) return { ok: false, message: WHY.brand };
    if (r.needsPassword) return { ok: false, message: WHY.password };
    let password = '';
    if (r.sealed) try { password = unseal(this.safeStorage, r.sealed); } catch { return { ok: false, message: WHY.password }; }
    const span = replaySpan(now, Number(secondsBack) || 60);
    const found = await askReplay({ host: r.host, port: r.port, user: r.user, password, brand, channel: cam.channel, ...span, describe: this.describe });
    if (found.refused) await this.markRefused(cameraId);
    return { ...found, ...span };
  }

  /** One ask per recorder before the engine opens many connections with a password that may have changed. */
  async preflight() {
    const config = this.load();
    const bad = [];
    await Promise.all(config.recorders.filter(r => r.user && !r.needsPassword).map(async r => {
      const cam = config.cameras.find(c => c.recorderId === r.id);
      if (!cam) return;
      const url = new URL(cam.small);
      let password = '';
      try { password = unseal(this.safeStorage, r.sealed); } catch { return; }
      const answer = await this.describe({ secure: url.protocol !== 'rtsp:', host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port) || 554, path: url.pathname + url.search, user: r.user, password, timeout: 4000 });
      if (answer.result === 'refused') bad.push(r.id);
    }));
    if (!bad.length) return;
    const fresh = this.load();
    for (const r of fresh.recorders) if (bad.includes(r.id)) r.needsPassword = true;
    saveConfig(this.file, fresh);
  }

  async check(form) {
    const where = { host: cleanHost(form.host), port: port(form.port), user: String(form.user ?? '').trim(), password: String(form.password ?? '') };
    const found = await this.scan({ ...where, brand: form.brand || 'auto' });
    if (!found.ok) return found;
    const checkId = id();
    this.pending.clear();
    this.pending.set(checkId, { where, found, name: form.name });
    return { ...found, checkId };
  }

  async add(checkId, picked) {
    const check = this.pending.get(checkId);
    if (!check) throw new Error('Check the connection again first.');
    const { where, found } = check;
    const brand = brandById(found.brand);
    const config = this.load();
    const recorder = {
      id: id(), kind: 'recorder', name: name(check.name, where.host), host: where.host, port: where.port,
      brand: brand.id, user: where.user, sealed: where.password ? seal(this.safeStorage, where.password) : '',
    };
    const cameras = found.channels.flatMap(ch => {
      const p = picked.find(x => x.channel === ch.channel);
      if (!p) return [];
      return [{ id: id(), recorderId: recorder.id, channel: ch.channel, name: name(p.name, `Camera ${ch.channel}`), codec: ch.codec, big: false,
        full: recorderAddress(where, brand.full(ch.channel)), small: recorderAddress(where, brand.small(ch.channel)) }];
    });
    if (!cameras.length) throw new Error('Tick at least one camera.');
    config.recorders.push(recorder);
    config.cameras.push(...cameras);
    this.pending.delete(checkId);
    await this.save(config);
    return cameras.length;
  }

  /** For anything without a brand entry: a full and a small stream address. */
  async addByAddress(form) {
    const full = cleanAddress(form.full || form.small);
    const small = cleanAddress(form.small || form.full);
    const user = String(form.user ?? '').trim() || full.user || small.user;
    const password = String(form.password ?? '') || full.password || small.password;
    const config = this.load();
    const title = name(form.name, `Camera ${config.cameras.length + 1}`);
    const recorder = { id: id(), kind: 'address', name: title, user, sealed: password ? seal(this.safeStorage, password) : '' };
    config.recorders.push(recorder);
    config.cameras.push({ id: id(), recorderId: recorder.id, name: title, big: false, full: full.address, small: small.address });
    await this.save(config);
  }

  async edit(recorderId, form) {
    const config = this.load();
    const r = config.recorders.find(x => x.id === recorderId);
    if (!r) throw new Error('That recorder is gone.');
    if (r.kind === 'recorder') {
      const host = cleanHost(form.host ?? r.host), newPort = port(form.port ?? r.port);
      const moved = host !== r.host || newPort !== r.port;
      // Otherwise a changed address would send the saved password somewhere new.
      if (moved && !form.password) throw new Error('Type the password again to change the address.');
      const brand = brandById(r.brand);
      Object.assign(r, { host, port: newPort });
      for (const cam of config.cameras) if (cam.recorderId === r.id) {
        cam.full = recorderAddress(r, brand.full(cam.channel));
        cam.small = recorderAddress(r, brand.small(cam.channel));
      }
    }
    r.name = name(form.name, r.name);
    if (form.user !== undefined) r.user = String(form.user).trim();
    if (form.password) {
      r.sealed = seal(this.safeStorage, form.password);
      delete r.needsPassword;
    }
    await this.save(config);
  }

  async removeRecorder(recorderId) {
    const config = this.load();
    this.drop(config, config.cameras.filter(c => c.recorderId === recorderId).map(c => c.id));
    config.recorders = config.recorders.filter(r => r.id !== recorderId);
    await this.save(config);
  }

  async removeCamera(cameraId) {
    const config = this.load();
    this.drop(config, [cameraId]);
    config.recorders = config.recorders.filter(r => config.cameras.some(c => c.recorderId === r.id));
    await this.save(config);
  }

  drop(config, ids) {
    config.cameras = config.cameras.filter(c => !ids.includes(c.id));
    for (const v of config.views) {
      v.cameras = v.cameras.filter(c => !ids.includes(c));
      if (v.layout) for (const list of ['order', 'large']) v.layout[list] = v.layout[list].filter(c => !ids.includes(c));
    }
  }

  /** The engine's stream list: <camera>s (small) and <camera>f (full). A recorder whose password is missing
   *  or turned down is left out, so the engine never keeps trying a bad login. */
  streams() {
    const config = this.load();
    const logins = new Map();
    for (const r of config.recorders) {
      if (r.needsPassword) continue;
      try { logins.set(r.id, { user: r.user, password: r.sealed ? unseal(this.safeStorage, r.sealed) : '' }); } catch { /* sealed on another PC or user */ }
    }
    return config.cameras.filter(c => logins.has(c.recorderId)).flatMap(c => {
      const { user, password } = logins.get(c.recorderId);
      return [
        { name: `${c.id}s`, url: streamAddress(c.small, user, password) },
        { name: `${c.id}f`, url: streamAddress(c.full, user, password) },
      ];
    });
  }
}
