import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeRecorder } from './fake-recorder.js';
import { BRANDS, brandById } from '../desktop/brands.js';
import { describe } from '../desktop/rtsp.js';
import { scan, MESSAGES } from '../desktop/scan.js';
import { cleanAddress, streamAddress } from '../desktop/addresses.js';
import { Recorders } from '../desktop/recorders.js';
import { redact } from '../desktop/engine.js';

const ODD = 'a@b:c/d#e?f%g h';
const storage = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(Buffer.from(s).map(b => b ^ 0x5a)), decryptString: b => Buffer.from(b.map(x => x ^ 0x5a)).toString() };

for (const auth of ['digest', 'basic']) {
  test(`finds the brand and leaves empty channels out (${auth} login, odd password)`, async () => {
    const hik = brandById('hikvision');
    const rec = await fakeRecorder({ password: ODD, auth, paths: [hik.small(2), hik.small(3), hik.small(17)], hevc: [hik.small(3)] });
    const r = await scan({ host: '127.0.0.1', port: rec.port, user: 'view', password: ODD });
    rec.close();
    assert.equal(r.brand, 'hikvision');
    assert.deepEqual(r.channels, [{ channel: 2, codec: 'H264' }, { channel: 3, codec: 'H265' }, { channel: 17, codec: 'H264' }]);
    assert.equal(rec.log.refused, 0);
  });
}

test('a wrong password is tried exactly once', async () => {
  const rec = await fakeRecorder({ paths: [BRANDS[0].small(1)] });
  const r = await scan({ host: '127.0.0.1', port: rec.port, user: 'view', password: 'nope' });
  rec.close();
  assert.equal(r.message, MESSAGES.refused);
  assert.equal(rec.log.refused, 1);
});

test('nothing answering, and answering with no picture, say different things', async () => {
  const rec = await fakeRecorder({ paths: [] });
  const none = await scan({ host: '127.0.0.1', port: rec.port, user: 'view', password: 'secret' });
  rec.close();
  assert.equal(none.code, 'nopicture');
  const off = await scan({ host: '127.0.0.1', port: rec.port, user: 'view', password: 'secret' });
  assert.equal(off.code, 'unreachable');
});

test('at most 4 channels are asked at a time', async () => {
  let now = 0, most = 0;
  const fake = async () => { most = Math.max(most, ++now); await new Promise(r => setImmediate(r)); now--; return { result: 'ok', codec: 'H264' }; };
  const r = await scan({ host: 'x' }, { describe: fake, maxChannels: 40 });
  assert.equal(r.channels.length, 40);
  assert.equal(most, 4);
});

test('a password with special characters is percent-encoded into the engine address', () => {
  const url = streamAddress('rtsp://192.0.2.1:554/a', 'v@w', ODD);
  const u = new URL(url);
  assert.equal(decodeURIComponent(u.password), ODD);
  assert.equal(decodeURIComponent(u.username), 'v@w');
  assert.ok(url.endsWith('/a#media=video#backchannel=0'));
  assert.ok(!redact(url).includes(encodeURIComponent(ODD)));
});

test('only camera addresses are allowed, and UniFi links are turned into rtspx', () => {
  for (const bad of ['exec:calc', 'ffmpeg:rtsp://x', 'http://x', 'echo:rtsp://x', '']) assert.throws(() => cleanAddress(bad), /rtsp/, bad);
  assert.equal(cleanAddress('rtsps://192.0.2.1:7441/AbC?enableSrtp').address, 'rtspx://192.0.2.1:7441/AbC');
  assert.deepEqual(cleanAddress('rtsp://u:p%40ss@192.0.2.1/x'), { address: 'rtsp://192.0.2.1/x', user: 'u', password: 'p@ss' });
});

test('saved passwords never reach the page or the settings file readable; editing and removing work', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json');
  const dahua = brandById('dahua');
  const rec = await fakeRecorder({ password: 'Sup3rSecret', paths: [dahua.small(1), dahua.small(2)] });
  let restarts = 0;
  const r = new Recorders({ file, safeStorage: storage, changed: async () => { restarts++; } });
  const found = await r.check({ host: '127.0.0.1', port: rec.port, user: 'view', password: 'Sup3rSecret' });
  rec.close();
  assert.equal(await r.add(found.checkId, [{ channel: 2, name: 'Door' }]), 1);
  await r.addByAddress({ name: 'Yard', full: 'rtsp://u:An0ther@192.0.2.9/main' });
  for (const text of [JSON.stringify(r.view()), readFileSync(file, 'utf8')]) assert.ok(!/Sup3rSecret|An0ther/.test(text));
  assert.ok(!JSON.stringify(r.view()).includes('sealed'));
  assert.equal(r.streams().length, 4);
  assert.ok(r.streams()[0].url.includes('view:Sup3rSecret@127.0.0.1'));
  const id = r.view().recorders[0].id;
  await assert.rejects(r.edit(id, { host: '192.0.2.7' }), /password again/);
  await r.edit(id, { host: '192.0.2.7', password: 'New1' });
  assert.ok(r.streams()[0].url.includes('view:New1@192.0.2.7'));
  await r.removeCamera(r.view().cameras[0].id);
  assert.equal(r.view().recorders.length, 1);
  await r.removeRecorder(r.view().recorders[0].id);
  assert.deepEqual(r.view(), { recorders: [], cameras: [], views: [], viewId: null, perPage: 0, seconds: 15, pinSet: false, decoding: 'auto', motionBoxes: true });
  r.prefs({ perPage: 12, seconds: 30 });
  r.prefs({ perPage: -1, seconds: 1 });
  assert.deepEqual([r.view().perPage, r.view().seconds], [12, 30]);
  assert.equal(restarts, 5);
});

test('a PC that cannot seal a password saves nothing', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json');
  const r = new Recorders({ file, safeStorage: { isEncryptionAvailable: () => false } });
  await assert.rejects(r.addByAddress({ full: 'rtsp://u:p@192.0.2.9/a' }), /nothing was saved/);
  assert.equal(r.view().cameras.length, 0);
});

test('a single ask reports the codec', async () => {
  const rec = await fakeRecorder({ paths: ['/x'], hevc: ['/x'] });
  assert.deepEqual(await describe({ host: '127.0.0.1', port: rec.port, path: '/x', user: 'view', password: 'secret' }), { result: 'ok', codec: 'H265' });
  rec.close();
});
