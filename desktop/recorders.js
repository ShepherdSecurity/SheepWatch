// Adding, changing and removing recorders and cameras. Passwords are saved sealed and never handed to the page.
import { randomUUID } from 'node:crypto';
import { brandById } from './brands.js';
import { cleanAddress, cleanHost, recorderAddress, streamAddress } from './addresses.js';
import { loadConfig, saveConfig } from './config-store.js';
import { seal, unseal } from './secrets.js';
import { scan as realScan } from './scan.js';

const id = () => randomUUID().replace(/-/g, '').slice(0, 12);
const name = (text, fallback) => String(text ?? '').trim().slice(0, 60) || fallback;
const port = value => {
  const n = Number(value || 554);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error('The port is a number, usually 554.');
  return n;
};

export class Recorders {
  constructor({ file, safeStorage, scan = realScan, changed = async () => {} }) {
    Object.assign(this, { file, safeStorage, scan, changed });
    this.pending = new Map();
  }

  load() { return loadConfig(this.file).config; }

  async save(config) {
    saveConfig(this.file, config);
    await this.changed();
  }

  /** How many on screen and how fast pages turn. Cameras don't change, so the engine keeps running. */
  prefs({ perPage, seconds } = {}) {
    const config = this.load();
    if (Number.isInteger(perPage) && perPage >= 0) config.perPage = perPage;
    if ([10, 15, 20, 30, 60].includes(seconds)) config.seconds = seconds;
    saveConfig(this.file, config);
  }

  /** What the page may see: no passwords, sealed or not. */
  view() {
    const c = this.load();
    return {
      recorders: c.recorders.map(({ sealed, ...r }) => r),
      cameras: c.cameras.map(({ full, small, ...cam }) => cam),
      perPage: c.perPage,
      seconds: c.seconds,
    };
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
    if (form.password) r.sealed = seal(this.safeStorage, form.password);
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
    for (const v of config.views) v.cameras = v.cameras.filter(c => !ids.includes(c));
  }

  /** The engine's stream list: <camera>s (small) and <camera>f (full). */
  streams() {
    const config = this.load();
    const logins = new Map(config.recorders.map(r => {
      let password = '';
      try { if (r.sealed) password = unseal(this.safeStorage, r.sealed); } catch { /* another PC or user: ask again */ }
      return [r.id, { user: r.user, password }];
    }));
    return config.cameras.flatMap(c => {
      const { user = '', password = '' } = logins.get(c.recorderId) ?? {};
      return [
        { name: `${c.id}s`, url: streamAddress(c.small, user, password) },
        { name: `${c.id}f`, url: streamAddress(c.full, user, password) },
      ];
    });
  }
}
