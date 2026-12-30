import test from 'node:test';
import assert from 'node:assert/strict';
import { catchUpRate, holdUntilBuffered, JUMP_SECONDS } from '../web/buffer.js';
import { DropRuns } from '../web/drop-runs.js';
import { describeReading, Health, worstFirst } from '../web/health.js';

test('it only speeds up when well behind, and keeps going until back near the reserve', () => {
  assert.equal(catchUpRate(3.9, 1), 1); // normal unevenness
  assert.equal(catchUpRate(4.1, 1), 1.05);
  assert.equal(catchUpRate(3, 1.05), 1.05);
  assert.equal(catchUpRate(2, 1.05), 1);
  assert.equal(JUMP_SECONDS, 5);
});

test('a camera that keeps running dry gets a bigger reserve, up to 2 s, and loses it after a quiet minute', () => {
  const on = {};
  let now = 0, check;
  const v = {
    list: [], currentTime: 0, paused: false, seeking: false,
    get buffered() { return { length: v.list.length, start: i => v.list[i][0], end: i => v.list[i][1] }; },
    addEventListener: (name, fn) => { on[name] = fn; }, pause() { v.paused = true; }, play() { v.paused = false; on.playing(); },
  };
  holdUntilBuffered(v, { clock: () => now, timers: { setInterval: fn => (check = fn), clearInterval: () => {} } });
  /** How much has to be buffered before a stop at `at` ends. */
  const needed = at => {
    now = at; v.list = []; on.waiting();
    for (let tenths = 1; ; tenths++) { v.list = [[0, tenths / 10]]; v.currentTime = 0; check(); if (!v.paused) return tenths / 10; }
  };
  on.playing();
  assert.deepEqual([needed(1000), needed(20000), needed(40000), needed(50000), needed(200000)], [1, 1.5, 2, 2, 1]);
});

test('holes in the frames shown are counted as runs', () => {
  const d = new DropRuns();
  let shown = 0;
  const show = i => d.frame(i / 30, ++shown);
  for (let i = 0; i < 10; i++) show(i);
  assert.equal(d.take(), 0);
  show(11); // one missing
  assert.equal(d.take(), 1);
  show(17); // five missing
  show(19);
  assert.equal(d.take(), 5);
  shown += 2; show(22); // the browser showed two it didn't report
  assert.equal(d.take(), 0);
  d.last = null; // a seek
  show(300);
  assert.equal(d.take(), 0);
});

const seen = more => ({ codec: 'H264', width: 640, height: 360, frames: 0, dropped: 0, behind: 1, frozen: false, gap: 0, catching: false, ...more });

test('Camera health says how frames were dropped, how long it caught up and how video arrived', () => {
  const h = new Health();
  h.begin('as');
  for (const t of [0, 33, 66, 99, 399]) h.data('as', 10, t);
  h.sample('as', seen({ catching: true }), 500);
  h.sample('as', seen({ dropped: 7, gap: 5 }), 1000);
  h.sample('as', seen({ dropped: 8, gap: 9 }), 1500); // a hole is never longer than what was dropped just now
  h.sample('as', seen({ dropped: 8, gap: 3 }), 2000); // nothing dropped: a hole alone doesn't count
  const r = h.read('as');
  assert.deepEqual([r.dropped, r.longestRun, r.catching, r.arrival], [8, 5, 0.25, 33]);
  const lines = Object.fromEntries(describeReading(r));
  assert.equal(lines['Time spent catching up, last 5 minutes'], '25%');
  h.sample('as', seen({ dropped: 8 }), 400000);
  assert.deepEqual([h.read('as').longestRun, h.read('as').catching, h.read('as').arrival], [0, 0, null]);
  h.sample('as', seen({ dropped: 9 }), 400500);
  assert.equal(Object.fromEntries(describeReading(h.read('as')))['Longest run of dropped frames, last 5 minutes'], '1 (one at a time)');
});

test('worst first puts a run of dropped frames above many single ones', () => {
  const h = new Health();
  for (const key of ['ss', 'rs', 'ts']) h.sample(key, seen(), 0);
  h.sample('ss', seen({ dropped: 300, gap: 1 }), 500);
  h.sample('rs', seen({ dropped: 6, gap: 6 }), 500);
  h.stop('ts', 100);
  assert.deepEqual(worstFirst([{ id: 's' }, { id: 'r' }, { id: 't' }], h).map(x => x.camera.id), ['t', 'r', 's']);
});
