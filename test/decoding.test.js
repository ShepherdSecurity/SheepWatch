import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyDecoding, decodingOf, decodingFor, graphicsLine, driverVersions, Decoders } from '../desktop/decoding.js';
import { saveConfig } from '../desktop/config-store.js';
import { createLog, scrub } from '../desktop/log.js';
import { createUpdates } from '../desktop/updates.js';
import { headline } from '../web/update-text.js';
import { Recorders } from '../desktop/recorders.js';
import { Health, describeReading, report } from '../web/health.js';
import { DecodeTrouble, FreezeWatch, Retry, troubleAdvice, whyNoPicture, learnCodec, h265Cameras, H265_ADVICE } from '../web/wall-logic.js';

test('only Processor only turns the graphics decoder off', () => {
  for (const [setting, on] of [['processor', true], ['graphics', false], ['auto', false]]) {
    const added = [];
    applyDecoding(setting, { appendSwitch: s => added.push(s) });
    assert.deepEqual(added, on ? ['disable-accelerated-video-decode'] : [], setting);
  }
  assert.equal(decodingOf({}), 'auto');
  assert.equal(decodingOf({ decoding: 'junk' }), 'auto');
});

test('the setting is saved without restarting the video engine', () => {
  let restarted = 0;
  const r = new Recorders({ file: join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json'), safeStorage: {}, changed: async () => restarted++ });
  assert.equal(r.setDecoding('auto'), false);
  assert.equal(r.setDecoding('processor'), true);
  assert.equal(r.view().decoding, 'processor');
  assert.throws(() => r.setDecoding('both'), /Unknown/);
  assert.equal(restarted, 0);
  assert.equal('decoding' in r.exportData(), false); // it belongs to this PC
});

const fails = (t, at, ...ids) => ids.forEach(id => t.error(`${id}s`, at));
const returns = (t, at, ...ids) => ids.forEach(id => t.back(`${id}s`, at));

test('a short failure is only logged, and the third one in an hour is shown', () => {
  const t = new DecodeTrouble();
  fails(t, 0, 'a');
  assert.equal(t.tick(30000), false); // one bad camera isn't the graphics card
  returns(t, 30000, 'a');
  for (const at of [100000, 700000]) {
    fails(t, at, 'a', 'b');
    assert.equal(t.tick(at + 9000), false);
    returns(t, at + 9000, 'a', 'b');
    assert.equal(t.tick(at + 20000), false);
  }
  fails(t, 1300000, 'a', 'b');
  assert.equal(t.tick(1300000), true);
  assert.deepEqual(t.cameraIds(), ['a', 'b']);
});

test('trouble that lasts over 10 s is shown, and goes away after 2 minutes with every camera fine', () => {
  const t = new DecodeTrouble();
  fails(t, 0, 'a', 'b');
  assert.equal(t.tick(9000), false);
  assert.equal(t.tick(10000), true);
  returns(t, 11000, 'a');
  assert.equal(t.tick(200000), true); // b is still without a picture
  returns(t, 200000, 'b');
  assert.equal(t.tick(201000), true);
  assert.equal(t.tick(300000, false), true); // in Setup: not watched, so not known to be fine
  assert.equal(t.tick(400000), true);
  fails(t, 450000, 'a');
  returns(t, 451000, 'a');
  assert.equal(t.tick(452000), true);
  assert.equal(t.tick(571000), true);
  assert.equal(t.tick(572000), false);
  assert.deepEqual(t.cameraIds(), []);
});

const cams = codec => [{ id: 'a', name: 'Door', codec }, { id: 'b', name: 'Hall', codec }];

test('H.265 cameras get their own advice and are never offered Processor only', () => {
  const advice = troubleAdvice({ cameras: cams('H265'), ids: ['a', 'b'], decoding: 'auto' });
  assert.deepEqual(advice, { text: H265_ADVICE, names: ['Door', 'Hall'], offer: false });
  const mixed = [...cams('H264'), { id: 'c', name: 'Lot', codec: 'H265' }];
  assert.equal(troubleAdvice({ cameras: mixed, ids: ['a', 'b'], decoding: 'auto' }).offer, false);
  assert.equal(troubleAdvice({ cameras: cams('H264'), ids: ['a'], decoding: 'auto' }).offer, true);
  assert.equal(troubleAdvice({ cameras: cams('H264'), ids: ['a'], decoding: 'graphics' }).offer, false);
  // What was seen playing wins over what the recorder said when it was added.
  assert.equal(troubleAdvice({ cameras: cams('H265'), ids: ['a'], decoding: 'auto', seen: () => 'H264' }).offer, true);
});

test('Processor only is refused with H.265 cameras and allowed with H.264 only', () => {
  const make = codec => {
    const file = join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json');
    saveConfig(file, { cameras: cams(codec), recorders: [], views: [] });
    return new Recorders({ file, safeStorage: {} });
  };
  assert.throws(() => make('H265').setDecoding('processor'), /H\.265/);
  assert.equal(make('H264').setDecoding('processor'), true);
  assert.equal(decodingFor({ decoding: 'processor', cameras: cams('H265') }), 'auto'); // saved by an older version
  assert.equal(decodingFor({ decoding: 'processor', cameras: cams('H264') }), 'processor');
});

test('a camera added as H.265 that plays H.264 is saved as H.264, and Processor only is then allowed', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json');
  saveConfig(file, { cameras: cams('H265'), recorders: [], views: [] });
  let restarted = 0;
  const open = () => new Recorders({ file, safeStorage: {}, changed: async () => restarted++ });
  const r = open();
  assert.throws(() => r.setDecoding('processor'), /H\.265/);
  for (const cam of r.view().cameras) {
    const codec = learnCodec(cam, 'video/mp4; codecs="avc1.640029"');
    assert.equal(codec, 'H264');
    assert.equal(r.setCodec(cam.id, codec), true);
  }
  const after = open(); // the app started again
  assert.deepEqual(after.view().cameras.map(c => c.codec), ['H264', 'H264']);
  assert.deepEqual(h265Cameras(after.view().cameras), []);
  assert.equal(after.setDecoding('processor'), true);
  assert.equal(decodingFor(after.load()), 'processor');
  assert.equal(restarted, 0); // the pictures keep running
});

test('nothing is saved when the codec is the same, unknown, or for no camera', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json');
  saveConfig(file, { cameras: cams('H264'), recorders: [], views: [] });
  const r = new Recorders({ file, safeStorage: {} });
  const before = statSync(file, { bigint: true }).mtimeNs;
  const cam = { id: 'a', codec: 'H264' };
  for (const codecs of ['video/mp4; codecs="avc1.640029"', '', undefined, 'video/mp4; codecs="vp09.00.10.08"']) assert.equal(learnCodec(cam, codecs), null, codecs);
  assert.equal(cam.codec, 'H264');
  assert.equal(learnCodec(cam, 'video/mp4; codecs="hvc1.1.6.L153.B0"'), 'H265');
  assert.equal(learnCodec(cam, 'video/mp4; codecs="hvc1.1.6.L153.B0"'), null); // told once
  for (const [id, codec] of [['a', 'H264'], ['a', 'VP9'], ['a', undefined], ['zz', 'H265']]) assert.equal(r.setCodec(id, codec), false);
  assert.equal(statSync(file, { bigint: true }).mtimeNs, before);
});

test('the log says what the graphics are and why decoding failed, with no names, addresses or passwords', () => {
  const line = graphicsLine({
    info: { gpuDevice: [{ vendorId: 0x8086, deviceId: 0x46a6, driverVersion: '31.0.101', active: true }] },
    saved: 'processor', running: 'auto', argv: ['--kiosk', '--user-data-dir=C:\\Users\\Pat', '--use-angle=d3d9', 'x'],
  });
  assert.equal(line, 'graphics card: vendor 8086 device 46a6; driver: 31.0.101; video decoding: processor (running auto: H.265 cameras); switches: --kiosk --user-data-dir --use-angle=d3d9');
  const written = [];
  const log = createLog({ file: join(mkdtempSync(join(tmpdir(), 'sw-')), 'a.log'), hidden: () => ['Camera 3', 'hunter22'], echo: l => written.push(l) });
  log('decode error on cam #3 (H265): PIPELINE_ERROR_DECODE at rtsp://admin:hunter22@10.0.0.9/ch1');
  assert.match(written[0], /cam #3 \(H265\): PIPELINE_ERROR_DECODE/);
  assert.doesNotMatch(written[0], /hunter22|10\.0\.0\.9|admin/);
  assert.match(report({ cameras: [], graphicsLog: [line] }), /driver: 31\.0\.101/);
});

test('the driver version stays readable, and addresses, names and passwords stay hidden', () => {
  const info = {
    gpuDevice: [{ vendorId: 0x10de, deviceId: 0x2482, driverVersion: '32.0.15.1234', active: true }],
    auxAttributes: { glRenderer: 'ANGLE (NVIDIA, GeForce (0x00002482) Direct3D11 vs_5_0 ps_5_0, D3D11-32.0.15.1234)' },
  };
  const written = [];
  const log = createLog({ file: join(mkdtempSync(join(tmpdir(), 'sw-')), 'a.log'), hidden: () => ['Front door', 'hunter22', '192.0.2.9'], echo: l => written.push(l) });
  const line = graphicsLine({ info, saved: 'auto', running: 'auto' });
  log(line, driverVersions(info));
  assert.match(written[0], /D3D11-32\.0\.15\.1234\); driver: 32\.0\.15\.1234;/);
  log(`${line} Front door hunter22 192.0.2.9 10.1.2.3:554 132.0.15.1234 32.0.15.12345`, driverVersions(info));
  assert.doesNotMatch(written[1], /Front door|hunter22|192\.0\.2\.9|10\.1\.2\.3|132\.0|12345/);
  assert.match(written[1], /driver: 32\.0\.15\.1234;/);
  log('dial 32.0.15.1234:554 failed'); // not the graphics line: it's an address
  assert.doesNotMatch(written[2], /32\.0\.15/);
  assert.equal(scrub('driver 10.0.0.9', ['10.0.0.9'], ['10.0.0.9']), 'driver [removed]'); // a recorder's address wins
  assert.deepEqual(driverVersions(null), []);
});

test('a copy built by hand says it cannot update itself', () => {
  const u = createUpdates({ updater: null, current: '0.2.0', handBuilt: true });
  assert.equal(headline(u.view()), "This copy can't update itself");
});

test('reconnects at once, then 2, 5 and 15 s, with no tight loop', () => {
  const r = new Retry();
  assert.deepEqual([r.next(), r.next()], [0, 2000]);
  r.moving(10000); r.moving(12000); // back for only 2 s
  assert.equal(r.next(), 5000);
  assert.equal(r.next(), 15000);
  assert.equal(r.next(), 15000);
  r.moving(100000); r.moving(130000);
  assert.equal(r.next(), 0);
});

test('a new connection gets the full wait, and the picture stays frozen until it moves', () => {
  const w = new FreezeWatch(0);
  w.check(5, 1000);
  assert.equal(w.check(5, 16000).frozen, true);
  w.restarted(20000);
  assert.deepEqual(w.check(0, 20500), { frozen: true, reconnect: false });
  assert.equal(w.check(1, 21000).frozen, false);
});

test('the picture says why it will not play', () => {
  const cam = { codec: 'H264' };
  assert.match(whyNoPicture(cam, true, { error: 'mse: streams: codecs not matched: video:H265 => video:H264' }), /H\.265/);
  assert.match(whyNoPicture(cam, true, { error: 'mse: streams: wrong response on DESCRIBE: 404 Not Found' }), /turned off/);
  assert.doesNotMatch(whyNoPicture(cam, true, { quality: 'f', error: '404 Not Found' }), /turned off/);
  assert.match(whyNoPicture(cam, true, { error: 'dial tcp: i/o timeout' }), /no data/);
  assert.match(whyNoPicture(cam, true, { hadData: false }), /no data/);
  assert.equal(whyNoPicture(cam, true), 'No picture, trying again');
});

test('health counts decode errors and reconnects, and says what decodes the picture', () => {
  const h = new Health();
  const errors = [];
  h.onDecodeError = e => errors.push(e.id);
  const seen = { codec: 'H264', width: 640, height: 360, frames: 1, dropped: 0, behind: 1, frozen: false };
  h.sample('as', { ...seen, decoder: 'Graphics card' }, 1000);
  h.lost('as', 'decode error', 2000);
  h.lost('as', 'no movement', 3000);
  h.sample('as', seen, 4000); // unknown for a moment: the last answer stays
  const rows = Object.fromEntries(describeReading(h.read('as')));
  assert.equal(rows['Decode errors, last 5 minutes'], '1');
  assert.equal(rows['Reconnects, last 5 minutes'], '2 (decode error 1, no movement 1)');
  assert.equal(rows['Decoded by'], 'Graphics card');
  h.lost('bs', 'decode error', 5000);
  assert.deepEqual(errors, ['a', 'b']);
  assert.equal(h.trouble.tick(20000), true);
  h.sample('as', seen, 400000);
  assert.equal(h.read('as').reconnects, 0);
  assert.match(report({ cameras: [{ id: 'a' }] }, h), /Decoded by Graphics card/);
});

test('the media log tells which videos are on the graphics card', () => {
  const d = new Decoders();
  const event = o => ({ value: JSON.stringify(o) });
  d.take('Media.playerEventsAdded', { playerId: '1', events: [event({ event: 'kLoad', url: 'blob:a' }), { value: 'junk' }] });
  assert.deepEqual(d.list(), []);
  d.take('Media.playerPropertiesChanged', { playerId: '1', properties: [{ name: 'kIsPlatformVideoDecoder', value: 'true' }] });
  d.take('Media.playerPropertiesChanged', { playerId: '2', properties: [{ name: 'kIsPlatformVideoDecoder', value: 'false' }] });
  d.take('Media.playerEventsAdded', { playerId: '2', events: [event({ event: 'kLoad', url: 'blob:b' })] });
  assert.deepEqual(d.list(), [['blob:a', true], ['blob:b', false]]);
  d.take('Media.playerEventsAdded', { playerId: '1', events: [event({ event: 'kWebMediaPlayerDestroyed' })] });
  d.take('Page.loadEventFired', {});
  assert.deepEqual(d.list(), [['blob:b', false]]);
});

test('a backup keeps the codec learned for a camera added by address', async () => {
  const r = new Recorders({ file: join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json'), safeStorage: {} });
  const address = 'rtsp://192.0.2.1:554/a';
  await r.importData({ sheepwatch: 1, recorders: [{ id: 'r', kind: 'address' }], views: [], cameras: [
    { id: 'a', recorderId: 'r', full: address, small: address, codec: 'H265' },
    { id: 'b', recorderId: 'r', full: address, small: address, codec: 'junk' },
  ] });
  assert.deepEqual(r.load().cameras.map(c => c.codec), ['H265', undefined]);
});
