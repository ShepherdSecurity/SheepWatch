import test from 'node:test';
import assert from 'node:assert/strict';
import { createPcLock } from '../desktop/pc-lock.js';
import { pc } from '../web/pc-lock.js';
import { Rotation } from '../web/wall-logic.js';

function setup(kiosk) {
  const running = new Set(), told = [];
  let id = 0, mode = kiosk;
  const blocker = {
    start: type => { assert.equal(type, 'prevent-display-sleep'); running.add(++id); return id; },
    stop: i => assert.ok(running.delete(i), 'stopped one that was running'),
  };
  const lock = createPcLock({ blocker, kiosk: () => mode, tell: v => told.push(v) });
  return { lock, running, told, started: () => id, kiosk: () => { mode = true; } };
}

test('in kiosk mode, lock lets the screens sleep and unlock holds them awake again', () => {
  const s = setup(true);
  s.lock.hold();
  s.lock.hold();
  assert.equal(s.running.size, 1);
  s.lock.lock();
  assert.equal(s.running.size, 0);
  s.lock.unlock();
  assert.equal(s.running.size, 1);
  assert.deepEqual(s.told, [true, false]);
});

test('the normal window never holds the screens itself, before or after a lock', () => {
  const s = setup(false);
  s.lock.hold();
  s.lock.lock();
  s.lock.unlock();
  assert.equal(s.started(), 0);
  assert.deepEqual(s.told, [true, false]);
});

test('two locks or two unlocks in a row do no harm', () => {
  const s = setup(true);
  s.lock.unlock();
  s.lock.hold();
  s.lock.lock();
  s.lock.lock();
  s.lock.unlock();
  s.lock.unlock();
  assert.equal(s.running.size, 1);
  assert.equal(s.started(), 2);
  assert.deepEqual(s.told, [true, false]);
});

test('a window opened while locked, even a new kiosk one, holds nothing until unlock', () => {
  const s = setup(false);
  s.lock.lock();
  s.kiosk();
  s.lock.hold();
  assert.equal(s.running.size, 0);
  assert.equal(s.lock.locked, true);
  s.lock.unlock();
  assert.equal(s.running.size, 1);
});

test('the page hears each change once, until it stops listening', () => {
  const heard = [];
  const stop = pc.onChange(v => heard.push(v));
  pc.set(undefined); // a browser, or an app that says nothing
  pc.set(true);
  pc.set(true);
  pc.set(false);
  stop();
  pc.set(true);
  pc.set(false);
  assert.deepEqual(heard, [true, false]);
});

test('pages stay put while locked and keep playing or paused as they were', () => {
  const jobs = new Map();
  let id = 0;
  const r = new Rotation({ preload() {}, show() {}, timers: { setTimeout: fn => { jobs.set(++id, fn); return id; }, clearTimeout: i => jobs.delete(i) } });
  r.set({ pages: 3, index: 1 });
  r.hold(true);
  r.set({ pages: 3, seconds: 10 }); // the page reloads or resizes while locked
  assert.equal(jobs.size, 0);
  r.hold(false);
  assert.equal(jobs.size, 2);
  assert.equal(r.index, 1);
  r.set({ playing: false });
  r.hold(true);
  r.hold(false);
  assert.equal(r.playing, false);
  assert.equal(jobs.size, 0);
});
