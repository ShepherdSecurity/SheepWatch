import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { loadConfig, saveConfig } from '../desktop/config-store.js';
import { seal, unseal } from '../desktop/secrets.js';
import { isKiosk, windowOptions, secondStart } from '../desktop/kiosk.js';
import { watchIdle } from '../web/idle.js';
import { unzipOne } from '../scripts/unzip.mjs';

const file = () => join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json');

test('a damaged config falls back to the last good copy', () => {
  const f = file();
  assert.equal(loadConfig(f).from, 'new');
  saveConfig(f, { cameras: [{ id: 1 }] });
  saveConfig(f, { cameras: [{ id: 1 }, { id: 2 }] });
  writeFileSync(f, '{"cameras": [');
  const r = loadConfig(f);
  assert.equal(r.from, 'backup');
  assert.equal(r.config.cameras.length, 1);
  saveConfig(f, r.config); // saving over a damaged file keeps the good backup
  assert.equal(JSON.parse(readFileSync(`${f}.bak`, 'utf8')).cameras.length, 1);
  writeFileSync(f, 'null');
  writeFileSync(`${f}.bak`, 'junk');
  assert.equal(loadConfig(f).from, 'new');
});

const fakeStorage = available => ({
  isEncryptionAvailable: () => available,
  encryptString: s => Buffer.from([...Buffer.from(s)].map(b => b ^ 0x5a)),
  decryptString: b => Buffer.from([...b].map(x => x ^ 0x5a)).toString(),
});

test('passwords make the round trip sealed, and are refused when sealing is not possible', () => {
  const ok = fakeStorage(true);
  const sealed = seal(ok, 'p@ss :/#?% word');
  assert.ok(!sealed.includes('p@ss'));
  assert.equal(unseal(ok, sealed), 'p@ss :/#?% word');
  assert.throws(() => seal(fakeStorage(false), 'x'), /nothing was saved/);
});

test('--kiosk turns on the kiosk options', () => {
  assert.ok(isKiosk(['SheepWatch.exe', '--kiosk']));
  assert.ok(!isKiosk(['SheepWatch.exe']));
  const k = windowOptions(true, 'p');
  assert.equal(k.kiosk, true);
  assert.equal(k.fullscreen, true);
  assert.equal(k.webPreferences.devTools, false);
  assert.equal(windowOptions(false, 'p').kiosk, undefined);
});

test('a second start brings the first to the front, and the kiosk shortcut switches to kiosk', () => {
  const calls = [];
  const win = { isMinimized: () => true, restore: () => calls.push('restore'), show: () => calls.push('show'), focus: () => calls.push('focus') };
  secondStart(win, ['x'], v => calls.push(`kiosk ${v}`));
  assert.deepEqual(calls, ['restore', 'show', 'focus']);
  calls.length = 0;
  secondStart(win, ['x', '--kiosk'], v => calls.push(`kiosk ${v}`));
  assert.equal(calls[0], 'kiosk true');
});

test('the pointer hides after 4 s without the mouse and comes back when it moves', () => {
  const handlers = {}, sets = [];
  let pending = null, wait = 0;
  const timers = { setTimeout: (fn, ms) => { pending = fn; wait = ms; return 1; }, clearTimeout: () => {} };
  watchIdle({ addEventListener: (t, h) => { handlers[t] = h; } }, v => sets.push(v), 4000, timers);
  assert.equal(wait, 4000);
  pending();
  handlers.mousemove();
  assert.deepEqual(sets, [false, true, false]);
});

test('the build reads the engine out of its zip', () => {
  const body = Buffer.from('engine'.repeat(50)), data = deflateRawSync(body), name = Buffer.from('a.exe');
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(30 + name.length + data.length, 16);
  assert.deepEqual(unzipOne(Buffer.concat([local, name, data, central, name, end])), body);
});

test('Electron stays on a supported major version', () => {
  const { devDependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(devDependencies.electron, /^\d+\.\d+\.\d+$/, 'pin an exact version');
  assert.ok(Number(devDependencies.electron.split('.')[0]) >= 43, 'Electron 43 is the oldest we ship: older ones get no security fixes');
});
