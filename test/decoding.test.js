import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyDecoding, decodingOf, Decoders } from '../desktop/decoding.js';
import { Recorders } from '../desktop/recorders.js';
import { Health, describeReading, report } from '../web/health.js';
import { DecodeWatch, FreezeWatch, Retry, whyNoPicture } from '../web/wall-logic.js';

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

test('Automatic speaks up once, after errors on 2 cameras in a minute', () => {
  const w = new DecodeWatch();
  assert.equal(w.add('a', 0), false);
  assert.equal(w.add('a', 1000), false); // one bad camera isn't the graphics card
  assert.equal(w.add('b', 70000), false); // over a minute apart
  assert.equal(w.add('c', 80000), true);
  assert.equal(w.add('d', 81000), false);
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
  let offered = 0;
  h.onTrouble = () => offered++;
  const seen = { codec: 'H264', width: 640, height: 360, frames: 1, dropped: 0, behind: 1, frozen: false };
  h.sample('as', { ...seen, decoder: 'Graphics card' }, 1000);
  h.lost('as', 'decode error', 2000);
  h.lost('as', 'no movement', 3000);
  h.sample('as', seen, 4000); // unknown for a moment: the last answer stays
  const rows = Object.fromEntries(describeReading(h.read('as')));
  assert.equal(rows['Decode errors, last 5 minutes'], '1');
  assert.equal(rows['Reconnects, last 5 minutes'], '2 (decode error 1, no movement 1)');
  assert.equal(rows['Decoded by'], 'Graphics card');
  assert.equal(offered, 0);
  h.lost('bs', 'decode error', 5000);
  assert.equal(offered, 1);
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
