import test from 'node:test';
import assert from 'node:assert/strict';
import { step, wrap, Rotation, FreezeWatch, whyNoPicture, sampleCameras } from '../web/wall-logic.js';
import { computeLayout, makePages } from '../web/grid-math.js';

function clock() {
  let now = 0, id = 0;
  const jobs = new Map();
  return {
    timers: { setTimeout: (fn, ms) => { jobs.set(++id, { at: now + ms, fn }); return id; }, clearTimeout: i => jobs.delete(i) },
    run(to) {
      for (;;) {
        const due = [...jobs].filter(([, j]) => j.at <= to).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        jobs.delete(due[0]); now = due[1].at; due[1].fn();
      }
      now = to;
    },
  };
}

test('on screen − and + stay between 1 and everyone', () => {
  assert.equal(step(0, 39, -1), 38);
  assert.equal(step(38, 39, 1), 0);
  assert.equal(step(0, 39, 1), 0);
  assert.equal(step(1, 39, -1), 1);
  assert.equal(step(60, 39, -1), 38);
  assert.equal(step(0, 1, -1), 0);
  assert.equal(wrap(-1, 4), 3);
});

test('every page shows all its cameras, the last one laid out for what it has', () => {
  const pages = makePages(sampleCameras(39), 12);
  assert.deepEqual(pages.map(p => p.length), [12, 12, 12, 3]);
  for (const p of pages) assert.equal(computeLayout(p.length, 16 / 9).tiles.length, p.length);
});

test('the next page connects 6 s before the switch', () => {
  const c = clock(), seen = [];
  let t = 0;
  const run = to => { for (; t < to; t++) c.run((t + 1) * 1000); };
  const r = new Rotation({ preload: i => seen.push([t + 1, 'load', i]), show: i => seen.push([t + 1, 'show', i]), timers: c.timers });
  r.set({ pages: 3, seconds: 10 });
  run(30);
  assert.deepEqual(seen.map(s => s.join(' ')), ['4 load 1', '10 show 1', '14 load 2', '20 show 2', '24 load 0', '30 show 0']);
  seen.length = 0;
  r.set({ playing: false });
  run(60);
  r.set({ playing: true, pages: 1 });
  run(90);
  assert.deepEqual(seen, []);
});

test('a picture that stops moving is covered after 8 s and reconnects every 15 s', () => {
  const w = new FreezeWatch(0);
  assert.equal(w.check(1, 1000).frozen, false);
  assert.equal(w.check(2, 2000).frozen, false);
  assert.equal(w.check(2, 9999).frozen, false);
  assert.equal(w.check(2, 10000).frozen, true);
  assert.equal(w.check(2, 14000).reconnect, false);
  assert.equal(w.check(2, 15000).reconnect, true);
  assert.equal(w.check(0, 20000).reconnect, false);
  assert.equal(w.check(0, 30000).reconnect, true);
  assert.equal(w.check(0.5, 31000).frozen, false);
});

test('a camera that never shows anything is covered too', () => {
  const w = new FreezeWatch(0);
  assert.equal(w.check(0, 7999).frozen, false);
  assert.equal(w.check(0, 8000).frozen, true);
});

test('an H.265 camera this PC cannot show says what to change', () => {
  assert.match(whyNoPicture({ codec: 'H265' }, false), /sub-stream to H\.264/);
  assert.equal(whyNoPicture({ codec: 'H265' }, true), 'No picture, trying again');
  assert.equal(whyNoPicture({ codec: 'H264' }, false), 'No picture, trying again');
});
