import test from 'node:test';
import assert from 'node:assert/strict';
import { computeLayout, makePages } from '../web/grid-math.js';

const area = l => l.tiles.reduce((a, t) => a + t.w * t.h, 0);
const overlaps = (a, b) => a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9 && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9;

test('39 cameras fill a wide TV exactly: 7x6 with one larger', () => {
  const l = computeLayout(39, 16 / 9);
  assert.deepEqual([l.cols, l.rows], [7, 6]);
  assert.equal(l.tiles.filter(t => t.s === 2).length, 1);
  assert.ok(Math.abs(area(l) - 1) < 1e-9);
});

test('every count from 1 to 128, on every screen shape, shows every camera without overlap', () => {
  for (const aspect of [16 / 9, 16 / 10, 21 / 9, 32 / 9, 4 / 3, 9 / 16, 0.45])
    for (let n = 1; n <= 128; n++)
      for (const want of [0, 1, 3]) {
        const { tiles, cols } = computeLayout(n, aspect, want);
        assert.equal(tiles.length, n, `${n} on ${aspect}`);
        for (const t of tiles) assert.ok(t.x >= -1e-9 && t.y >= -1e-9 && t.x + t.w <= 1 + 1e-9 && t.y + t.h <= 1 + 1e-9);
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) assert.ok(!overlaps(tiles[i], tiles[j]), `${n}/${aspect}: ${i},${j}`);
        assert.ok(cols >= 1);
      }
});

test('a wide TV never has more than two empty spots', () => {
  for (let n = 3; n <= 64; n++) {
    const l = computeLayout(n, 16 / 9);
    const empty = Math.round((1 - area(l)) * l.cols * l.rows);
    assert.ok(empty <= 2, `${n} cameras left ${empty} empty`);
  }
});

test('marked cameras really get a larger tile', () => {
  for (const n of [9, 16, 25, 36, 39]) assert.ok(computeLayout(n, 16 / 9, 1).tiles[0].s >= 2, String(n));
});

test('pages: the last page is laid out for what it has', () => {
  const cams = Array.from({ length: 39 }, (_, i) => ({ id: i, big: i === 14 }));
  assert.deepEqual(makePages(cams, 12).map(p => p.length), [12, 12, 12, 3]);
  assert.equal(makePages(cams, 12)[1][0].id, 14);
  assert.deepEqual(makePages(cams, 0).map(p => p.length), [39]);
  assert.deepEqual(makePages([], 0), []);
});
