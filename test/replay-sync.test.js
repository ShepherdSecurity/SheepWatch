import test from 'node:test';
import assert from 'node:assert/strict';
import { ReplayClock, nudge, MAX_CAMERAS, TOO_MANY } from '../web/replay-sync.js';

const BEGIN = 1_800_000_000;
const STEP = 100;

/** Fake streams: each takes `delay` ms to show a picture, plays `skew` times too fast, and has no recording in `gap`. */
function world(specs, { end = BEGIN + 600 } = {}) {
  const clock = new ReplayClock({ begin: BEGIN, end, now: 0 });
  const streams = {};
  for (const [id, spec] of Object.entries(specs)) {
    clock.add(id);
    streams[id] = { delay: 500, skew: 1, gap: null, opens: 0, ...spec };
  }
  const inGap = (s, t) => s.gap && t >= s.gap[0] && t < s.gap[1];
  const w = { clock, streams, now: 0, last: null };
  w.run = seconds => {
    for (const stop = w.now + seconds * 1000; w.now < stop;) {
      w.now += STEP;
      const pictures = {};
      for (const [id, s] of Object.entries(streams)) {
        if (s.none) pictures[id] = { none: true };
        else if (s.at !== undefined && w.now >= s.shows) pictures[id] = { at: s.at };
      }
      w.last = clock.tick(w.now, pictures);
      for (const [id, s] of Object.entries(streams)) {
        const todo = w.last.cameras[id];
        if (todo.do === 'open') {
          s.opens++;
          s.none = !!inGap(s, todo.at);
          Object.assign(s, { at: s.none ? undefined : todo.at, shows: w.now + s.delay, rate: 0 });
        } else s.rate = todo.do === 'play' ? todo.rate : 0;
        if (s.at !== undefined && w.now >= s.shows) {
          s.at += (STEP / 1000) * s.rate * s.skew;
          if (inGap(s, s.at)) Object.assign(s, { at: undefined, none: true });
        }
      }
    }
    return w.last;
  };
  w.off = id => streams[id].at - clock.time(w.now);
  return w;
}

const close = (w, ...ids) => {
  for (const id of ids) assert.ok(Math.abs(w.off(id)) <= 0.5, `${id} is ${w.off(id).toFixed(2)} s off`);
};

test('the clock starts when every camera has a picture', () => {
  const w = world({ a: { delay: 300 }, b: { delay: 2000 } });
  assert.equal(w.run(1.5).time, BEGIN);
  assert.equal(w.last.cameras.a.do, 'hold');
  assert.equal(w.last.cameras.b.label, 'Loading');
  w.run(5);
  assert.ok(w.last.time > BEGIN + 3);
  close(w, 'a', 'b');
});

test('after 5 s it starts without the late one, which catches up', () => {
  const w = world({ a: {}, b: { delay: 7000 } });
  assert.equal(w.run(4.9).time, BEGIN);
  w.run(1);
  assert.ok(w.last.time > BEGIN);
  assert.equal(w.last.cameras.b.label, 'Loading');
  w.run(30);
  close(w, 'a', 'b');
});

test('nothing starts while no camera has a picture', () => {
  const w = world({ a: { delay: 8000 }, b: { delay: 9000 } });
  assert.equal(w.run(7).time, BEGIN);
  w.run(20);
  close(w, 'a', 'b');
});

test('drifting pictures are nudged back and stay within half a second', () => {
  const w = world({ a: { skew: 1.02 }, b: { skew: 0.98 }, c: {} });
  for (let i = 0; i < 100; i++) { w.run(2); close(w, 'a', 'b', 'c'); }
  assert.equal(w.streams.a.opens + w.streams.b.opens, 2, 'no reopening for a small drift');
});

test('the nudge stays between 0.95 and 1.05 of the speed', () => {
  assert.equal(nudge(0.2), 1);
  assert.equal(nudge(0.4), 0.96);
  assert.equal(nudge(0.9), 0.95);
  assert.equal(nudge(-0.9), 1.05);
  assert.equal(nudge(-0.9, 0.5), 0.525);
});

test('a slow camera that falls behind is opened ahead far enough to keep up', () => {
  const w = world({ a: {}, b: { delay: 3000 } });
  w.run(10);
  w.streams.b.at -= 20;
  w.run(20);
  close(w, 'a', 'b');
  assert.equal(w.streams.b.opens, 2);
});

test('a picture a few seconds ahead waits, far ahead is opened again', () => {
  const w = world({ a: {}, b: {} });
  w.run(10);
  w.streams.b.at += 4;
  w.run(10);
  close(w, 'a', 'b');
  assert.equal(w.streams.b.opens, 1);
  w.streams.b.at += 60;
  w.run(10);
  close(w, 'a', 'b');
  assert.equal(w.streams.b.opens, 2);
});

test('a gap says "No recording here" and the camera joins again after it', () => {
  const w = world({ a: {}, b: { gap: [BEGIN + 10, BEGIN + 30] } });
  w.run(20);
  assert.equal(w.last.cameras.b.label, 'No recording here');
  close(w, 'a');
  w.run(30);
  assert.equal(w.last.cameras.b.label, '');
  close(w, 'a', 'b');
});

test('a camera with nothing at the start does not hold the others up', () => {
  const w = world({ a: {}, b: { gap: [BEGIN - 5, BEGIN + 5] } });
  w.run(2);
  assert.ok(w.last.time > BEGIN);
  w.run(20);
  close(w, 'a', 'b');
});

test('pause, jumps and half speed keep everyone together', () => {
  const w = world({ a: { delay: 200 }, b: { delay: 1500 } });
  w.run(12);
  w.clock.pause(w.now);
  const paused = w.clock.time(w.now);
  w.run(5);
  assert.equal(w.last.time, paused);
  assert.deepEqual([w.last.cameras.a.do, w.last.cameras.b.do], ['hold', 'hold']);
  w.clock.jump(60, w.now);
  w.run(5);
  assert.equal(w.last.time, paused + 60);
  close(w, 'a', 'b');
  w.clock.play(w.now);
  w.run(10);
  close(w, 'a', 'b');
  w.clock.jump(-10, w.now);
  w.clock.setSpeed(0.5, w.now);
  w.run(12);
  close(w, 'a', 'b');
});

test('jumps stay inside the clip and it stops at the end', () => {
  const w = world({ a: {} }, { end: BEGIN + 20 });
  w.run(3);
  w.clock.jump(-600, w.now);
  assert.equal(w.clock.time(w.now), BEGIN);
  const last = w.run(40);
  assert.deepEqual([last.time, last.playing, last.cameras.a.do], [BEGIN + 20, false, 'hold']);
  const opens = w.streams.a.opens;
  w.run(30);
  assert.equal(w.streams.a.opens, opens, 'no looping at the end');
});

test('a fifth camera is refused in plain words', () => {
  const clock = new ReplayClock({ begin: BEGIN, end: BEGIN + 60, now: 0 });
  for (let i = 1; i <= MAX_CAMERAS; i++) assert.deepEqual(clock.add(`c${i}`), { ok: true });
  assert.deepEqual(clock.add('c5'), { ok: false, message: TOO_MANY });
  assert.deepEqual(clock.add('c1'), { ok: true });
  clock.remove('c1');
  assert.deepEqual(clock.add('c5'), { ok: true });
});
