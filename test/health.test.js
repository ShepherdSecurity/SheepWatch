import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { holdUntilBuffered, ready } from '../web/buffer.js';
import { FreezeWatch } from '../web/wall-logic.js';
import { Health, report, worstFirst } from '../web/health.js';
import { createLog, scrub } from '../desktop/log.js';
import { byLine } from '../desktop/engine.js';

const ranges = list => ({ length: list.length, start: i => list[i][0], end: i => list[i][1] });

/** A video element with a clock of its own: it plays what has arrived and runs dry like the real one. */
function fakeVideo() {
  const on = {};
  const v = {
    list: [], currentTime: 0, paused: true, seeking: false, dry: false,
    get buffered() { return ranges(v.list); },
    addEventListener: (name, fn) => (on[name] ??= []).push(fn),
    fire: name => on[name]?.forEach(fn => fn()),
    pause() { v.paused = true; },
    play() { v.paused = false; v.dry = false; v.fire('playing'); return Promise.resolve(); },
    advance(seconds) {
      if (v.paused || v.dry) return;
      const end = v.list.at(-1)?.[1] ?? 0;
      v.currentTime = Math.min(end, v.currentTime + seconds);
      if (v.currentTime >= end) { v.dry = true; v.fire('waiting'); }
    },
  };
  return v;
}
const fakeTimers = () => {
  const jobs = new Set();
  return { timers: { setInterval: fn => { jobs.add(fn); return fn; }, clearInterval: fn => jobs.delete(fn) }, tick: () => [...jobs].forEach(fn => fn()), jobs };
};

test('a picture that runs dry is held until a second is ready', () => {
  const v = fakeVideo(), t = fakeTimers();
  let stops = 0;
  holdUntilBuffered(v, { timers: t.timers, onStop: () => stops++ });
  v.fire('waiting'); // starting up: a wait, not a stop
  v.list = [[2, 2.6]];
  t.tick();
  assert.equal(v.paused, true);
  assert.equal(v.currentTime, 0); // never moved while holding, so the freeze rule still sees it
  v.list = [[2, 3.05]];
  t.tick();
  assert.equal(v.paused, false);
  assert.equal(v.currentTime, 2);
  assert.equal(t.jobs.size, 0);
  v.advance(5);
  assert.equal(stops, 1);
  assert.equal(v.paused, true);
  v.fire('emptied'); // a new connection ends the hold
  assert.equal(t.jobs.size, 0);
});

test('a gap in the video counts what is past it, and a seek is left alone', () => {
  assert.deepEqual(ready(ranges([[0, 5], [8, 9.5]]), 4.5), { from: 4.5, ahead: 2 });
  assert.deepEqual(ready(ranges([[0, 5], [8, 9.5]]), 5), { from: 8, ahead: 1.5 });
  assert.deepEqual(ready(ranges([]), 3), { from: 3, ahead: 0 });
  const v = fakeVideo(), t = fakeTimers();
  holdUntilBuffered(v, { timers: t.timers });
  v.seeking = true;
  v.fire('waiting');
  assert.equal(t.jobs.size, 0);
});

test('39 pictures fed unevenly have no stops after the first 5 s', () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const late = [];
  for (let camera = 0; camera < 39; camera++) {
    const v = fakeVideo(), t = fakeTimers();
    let now = 0;
    holdUntilBuffered(v, { timers: t.timers, onStop: () => { if (now > 5000) late.push([camera, now]); } });
    v.play(); v.fire('waiting');
    let arrives = 0, frame = 0;
    for (now = 0; now < 60000; now += 20) {
      // 10 frames a second, each up to 0.7 s late, in order.
      while (frame * 100 >= 0 && arrives <= now) {
        if (frame) v.list = [[0, frame / 10]];
        frame++;
        arrives = Math.max(arrives, (frame - 1) * 100 + random() * 700);
      }
      if (now % 100 === 0) t.tick();
      v.advance(0.02);
    }
  }
  assert.deepEqual(late, []);
});

test('holding does not hide a frozen picture', () => {
  const w = new FreezeWatch(0);
  w.check(12, 1000);
  assert.equal(w.check(12, 9000).frozen, true);
});

test('readings cover the last 5 minutes, worst first', () => {
  const h = new Health();
  const seen = frames => ({ codec: 'H264', width: 640, height: 360, frames, dropped: 0, behind: 1.2, frozen: false });
  h.begin('as');
  h.stop('as', 1000);
  h.data('as', 1000, 1000);
  h.data('as', 1000, 3500);
  h.sample('as', seen(0), 4000);
  h.data('as', 50000, 5000);
  h.sample('as', { ...seen(20), dropped: 3 }, 6000);
  const r = h.read('as');
  assert.deepEqual([r.fps, r.kbps, r.stops, r.longestWait, r.dropped, r.behind], [10, 200, 1, 2.5, 3, 1.2]);
  h.sample('as', seen(30), 400000);
  assert.deepEqual([h.read('as').stops, h.read('as').longestWait, h.read('as').dropped], [0, 0, 0]);
  h.sample('bs', seen(0), 1000);
  h.stop('bs', 1000);
  assert.deepEqual(worstFirst([{ id: 'c' }, { id: 'a' }, { id: 'b' }], h).map(x => x.camera.id), ['b', 'a', 'c']);
  assert.equal(h.read('never'), null);
});

test('the report has no names, addresses or passwords', () => {
  const text = report({
    version: '0.1.0',
    recorders: [{ id: 'r', name: 'Main office', host: '192.0.2.9', user: 'viewer', brand: 'uniview' }],
    cameras: [{ id: 'a', recorderId: 'r', name: 'Nursery door', channel: 4 }],
  }, new Health());
  for (const word of ['Main office', '192.0.2.9', 'viewer', 'Nursery']) assert.ok(!text.includes(word), word);
  assert.match(text, /Camera 1 \(recorder 1 uniview channel 4\): Picture Not on screen yet/);
});

test('the log has no names, addresses or passwords, and stays in two files', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sw-')), 'sheepwatch.log');
  const log = createLog({ file, limit: 600, hidden: () => ['Nursery door', 'viewer', 'S3cret!pw', 'nvr.local'], echo: () => {} });
  log('dial rtsp://viewer:S3cret!pw@nvr.local:554/c1 failed: lookup NVR.local');
  log('read tcp 192.0.2.9:554 and [fe80::1%12]:554 for Nursery door by viewer S3cret!pw');
  const text = readFileSync(file, 'utf8');
  for (const word of ['viewer', 'S3cret', 'nvr.local', '192.0.2.9', 'fe80', 'Nursery']) assert.ok(!text.toLowerCase().includes(word.toLowerCase()), word);
  assert.equal(scrub('at 12:45:10 on 127.0.0.1:5000'), 'at 12:45:10 on 127.0.0.1:5000');
  assert.equal(scrub('peer 2001:db8:0:1:2:3:4:5 gone'), 'peer [address] gone');
  for (let i = 0; i < 20; i++) log(`engine line ${i}`);
  const old = file.replace(/\.log$/, '.old.log');
  assert.ok(existsSync(old));
  assert.ok(statSync(file).size <= 600 && statSync(old).size <= 600);
});

test('the engine is read a whole line at a time', () => {
  const out = new EventEmitter(), lines = [];
  byLine(out, l => lines.push(l));
  out.emit('data', Buffer.from('one rtsp://u:pa'));
  out.emit('data', Buffer.from('ss@h/x\ntwo'));
  out.emit('end');
  assert.deepEqual(lines, ['one rtsp://u:pass@h/x', 'two']);
});

const reading = (player, frames, dropped) => ({ player, codec: 'H265', width: 640, height: 360, frames, dropped, behind: 1, frozen: false });

test("a second player's totals are never counted as new drops", () => {
  const h = new Health(), grid = {}, small = {};
  h.begin('as');
  for (let t = 1; t <= 10; t++) h.sample('as', reading(grid, 90000 + t * 10, 77), t * 500);
  const before = h.read('as');
  for (let t = 11; t <= 20; t++) h.sample('as', t % 2 ? reading(small, t * 10, 1) : reading(grid, 90000 + t * 10, 77), t * 500);
  h.sample('as', reading(grid, 90210, 77), 10500);
  h.sample('as', reading(grid, 90220, 77), 11000);
  assert.equal(h.read('as').dropped, before.dropped);
  assert.equal(h.read('as').fps, before.fps);
});

test('a new player after a reconnect counts from nothing', () => {
  const h = new Health(), first = {}, second = {};
  h.begin('as');
  h.sample('as', reading(first, 100, 8), 500);
  h.begin('as');
  h.sample('as', reading(second, 10, 2), 1000);
  h.sample('as', reading(second, 20, 2), 1500);
  assert.equal(h.read('as').dropped, 10);
  assert.equal(h.read('as').fps, 20);
});

test("a rise bigger than any camera could send is thrown out", () => {
  const h = new Health(), p = {};
  h.begin('as');
  h.sample('as', reading(p, 100, 2), 500);
  h.sample('as', reading(p, 110, 2), 1000);
  h.sample('as', reading(p, 40000, 13620), 1500);
  assert.equal(h.read('as').dropped, 2);
  assert.equal(h.read('as').fps, 20); // the last good figure stays
  h.sample('as', reading(p, 40010, 13621), 2000);
  assert.equal(h.read('as').dropped, 3);
  assert.equal(h.read('as').fps, 20);
});

test('frames of a picture nobody can see are not counted as dropped', () => {
  const h = new Health(), p = {};
  h.begin('as');
  h.sample('as', reading(p, 100, 2), 500);
  h.sample('as', { ...reading(p, 115, 17), unseen: true }, 1000);
  h.sample('as', { ...reading(p, 130, 32), unseen: true }, 1500);
  h.sample('as', reading(p, 145, 38), 2000); // counted late
  assert.equal(h.read('as').dropped, 2);
  h.sample('as', reading(p, 160, 39), 2500);
  assert.equal(h.read('as').dropped, 3);
});
