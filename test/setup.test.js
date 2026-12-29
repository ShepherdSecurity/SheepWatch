import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Recorders } from '../desktop/recorders.js';
import { makePin, matches, PinGate } from '../desktop/pin.js';
import { loadConfig } from '../desktop/config-store.js';
import { viewCameras, isRefusal } from '../web/wall-logic.js';
import { fakeRecorder } from './fake-recorder.js';

const storage = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(Buffer.from(s).map(b => b ^ 0x5a)), decryptString: b => Buffer.from(b.map(x => x ^ 0x5a)).toString() };
const file = () => join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json');

async function three(path = file()) {
  const r = new Recorders({ file: path, safeStorage: storage });
  for (const n of ['A', 'B', 'C']) await r.addByAddress({ name: n, full: `rtsp://u:Pa55word@192.0.2.9/${n}` });
  return r;
}
const names = r => r.view().cameras.map(c => c.name);

test('order, larger, names and views survive a restart; removing a camera takes it out of its views', async () => {
  const path = file();
  const r = await three(path);
  const [a, b, c] = r.view().cameras.map(x => x.id);
  r.moveCamera(c, 0);
  r.setLarger(b, true);
  r.renameCamera(a, 'Front door');
  const view = r.saveView({ name: 'Kids area', cameras: [a, b], perPage: 1, seconds: 30 });
  r.startOn(view);
  const again = new Recorders({ file: path, safeStorage: storage });
  assert.deepEqual(names(again), ['C', 'Front door', 'B']);
  assert.equal(again.view().cameras[2].big, true);
  assert.equal(again.view().viewId, view);
  assert.deepEqual(again.view().views[0], { id: view, name: 'Kids area', cameras: [a, b], perPage: 1, seconds: 30 });
  await again.removeCamera(a);
  assert.deepEqual(again.view().views[0].cameras, [b]);
  assert.throws(() => again.saveView({ name: '', cameras: [b] }), /name/);
  assert.throws(() => again.saveView({ name: 'x', cameras: [] }), /camera/);
  again.prefs({ viewId: view, perPage: 2, seconds: 60 });
  assert.deepEqual([again.view().views[0].perPage, again.view().perPage], [2, 0]);
  again.removeView(view);
  assert.deepEqual([again.view().views, again.view().viewId], [[], null]);
});

test('a view shows its own cameras, and everyone if it has none left', () => {
  const cams = [{ id: 'a' }, { id: 'b' }];
  assert.deepEqual(viewCameras(cams, { cameras: ['b'] }), [{ id: 'b' }]);
  assert.equal(viewCameras(cams, null), cams);
  assert.equal(viewCameras(cams, { cameras: [] }), cams);
});

test('the PIN is a salted hash; five wrong tries wait 30 s', async () => {
  assert.throws(() => makePin('12'), /4 to 12/);
  assert.throws(() => makePin('12ab'), /4 to 12/);
  const stored = makePin('4711');
  assert.notEqual(stored, makePin('4711'));
  assert.ok(!stored.includes('4711') && matches(stored, '4711') && !matches(stored, '4712') && !matches('junk', '4711'));
  let now = 0;
  const gate = new PinGate(() => now);
  for (let i = 0; i < 4; i++) assert.throws(() => gate.check(stored, '0000'), /Wrong PIN/);
  assert.throws(() => gate.check(stored, '0000'), /Wait 30 s/);
  now = 29000;
  assert.throws(() => gate.check(stored, '4711'), /Wait 1 s/);
  now = 30000;
  gate.check(stored, '4711');
});

test('a forgotten PIN is one line to delete, and the page never sees the hash', async () => {
  const path = file();
  const r = await three(path);
  r.setPin('4711');
  assert.equal(r.view().pinSet, true);
  assert.ok(!JSON.stringify(r.view()).includes(loadConfig(path).config.pin));
  const lines = readFileSync(path, 'utf8').split('\n');
  assert.match(lines[1], /^ {2}"pin": "/);
  writeFileSync(path, lines.toSpliced(1, 1).join('\n'));
  assert.equal(loadConfig(path).from, 'file');
  assert.equal(r.view().pinSet, false);
  assert.equal(r.view().cameras.length, 3);
});

test('export has no passwords or PIN; import asks for them again and checks every address', async () => {
  const r = await three();
  r.setPin('4711');
  const data = r.exportData();
  const text = JSON.stringify(data);
  assert.ok(!/Pa55word|sealed|pin/.test(text));
  const other = new Recorders({ file: file(), safeStorage: storage });
  assert.equal(await other.importData(JSON.parse(text)), 3);
  assert.ok(other.view().recorders.every(x => x.needsPassword));
  assert.deepEqual(other.streams(), []);
  await other.edit(other.view().recorders[0].id, { password: 'again' });
  assert.equal(other.streams().length, 2);
  data.cameras[0].full = 'exec:calc';
  await assert.rejects(other.importData(data), /rtsp/);
  await assert.rejects(other.importData({ sheepwatch: 2 }), /backup/);
});

test('a changed password is tried once, then the engine stops using it', async () => {
  const rec = await fakeRecorder({ password: 'new-one', paths: ['/x'] });
  let restarts = 0;
  const r = new Recorders({ file: file(), safeStorage: storage, changed: async () => { restarts++; } });
  await r.addByAddress({ full: `rtsp://view:old@127.0.0.1:${rec.port}/x` });
  await r.preflight();
  await r.preflight();
  rec.close();
  assert.equal(rec.log.refused, 1);
  assert.deepEqual(r.streams(), []);
  await r.markRefused(r.view().cameras[0].id);
  assert.equal(restarts, 1, 'already stopped: no second restart');
});

test('the engine saying the password is wrong counts as refused', () => {
  assert.ok(isRefusal({ type: 'error', value: 'mse: streams: wrong user/pass' }));
  assert.ok(!isRefusal({ type: 'error', value: 'mse: streams: dial tcp: i/o timeout' }));
  assert.ok(!isRefusal({ type: 'mse', value: 'video/mp4' }));
});
