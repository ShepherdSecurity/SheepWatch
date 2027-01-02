import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { History, Motion, REPORT_FOR, boxesIn, history, motionText, steady } from '../web/motion.js';
import { KEPT, saveMotionReport } from '../desktop/motion-reports.js';

// Made-up grids only.
const grid = (...moving) => {
  const cells = new Uint8Array(396);
  for (const [x, y, strength = 1] of moving) cells[y * 22 + x] = strength;
  return cells;
};
const shown = grids => grids.map((_, i) => boxesIn(steady(grids, i)).length);

test('a one-off burst all over the picture draws nothing', () => {
  const burst = grid([1, 1], [9, 2, 0xff], [20, 5], [4, 14], [15, 16]);
  assert.deepEqual(shown([grid(), grid(), burst, grid(), grid()]), [0, 0, 0, 0, 0]);
  assert.deepEqual(shown([burst]), [0]);
});

test('a group moving 1 or 2 cells a grid is drawn from its first grid, however faint', () => {
  for (const step of [1, 2]) {
    const walk = [grid(), grid([3, 8]), grid([3 + step, 8]), grid([3 + 2 * step, 8, 3]), grid()];
    assert.deepEqual(shown(walk), [0, 1, 1, 1, 0], `step ${step}`);
    assert.equal(steady(walk, 1), walk[1]);
  }
});

test('one missing grid in between is fine, two are not', () => {
  assert.deepEqual(shown([grid([5, 5]), grid(), grid([9, 5])]), [1, 0, 1]); // 4 cells over 2 grids
  assert.deepEqual(shown([grid([5, 5]), grid(), grid([5, 10])]), [0, 0, 0]);
  assert.deepEqual(shown([grid([5, 5]), grid(), grid(), grid([5, 5])]), [0, 0, 0, 0]);
});

test('how near is near: 2 cells for the next grid, 4 for the one after, across or down', () => {
  const pair = (x, y) => shown([grid([8, 8]), grid([x, y])]);
  assert.deepEqual(pair(10, 10), [1, 1]);
  assert.deepEqual(pair(11, 8), [0, 0]);
  assert.deepEqual(pair(8, 5), [0, 0]);
  assert.deepEqual(shown([grid([21, 3]), grid([0, 4])]), [0, 0]); // the end of a row isn't next to the next one
});

test('two things moving at once both show, and noise far from them does not', () => {
  const grids = [grid([2, 2], [18, 14]), grid([3, 2], [17, 14], [11, 1]), grid([4, 2], [16, 14])];
  assert.deepEqual(shown(grids), [2, 2, 2]);
  assert.deepEqual(steady(grids, 1), grid([3, 2], [17, 14]));
});

test('what is on screen is decided again when the later grids arrive', () => {
  const m = new Motion(), first = grid([3, 3]);
  m.add(10, first);
  assert.deepEqual(m.current(9.8, 0), grid()); // nothing to go on yet
  m.add(10.2, grid([4, 3]));
  assert.equal(m.current(9.8, 50), first);
  assert.equal(m.current(9.8, 100), first);
});

test('the grids before are still looked at as the picture plays on', () => {
  const m = new Motion(), cells = [grid([3, 3]), grid(), grid([6, 3]), grid(), grid(), grid([6, 3])];
  cells.forEach((c, i) => m.add(10 + i / 5, c));
  const at = i => m.current(9.8 + i / 5 + 0.01, i);
  assert.equal(at(0), cells[0]); // 2 grids on, 3 cells off
  assert.equal(at(2), cells[2]);
  assert.deepEqual(at(5), grid()); // the last movement was 3 grids ago
});

test('the report holds 2 minutes of raw grids and what passed the filter', () => {
  const h = new History(), link = {}, again = {}, start = new Date(2027, 0, 1, 23, 5, 7, 40).getTime();
  h.add(start, grid([0, 0]), link);
  h.add(start + 200, grid([1, 0, 0xab]), link);
  h.add(start + 400, grid([20, 10]), again); // a new connection isn't compared with the old one
  const lines = h.text(start + 400).trimEnd().split('\n').slice(2).map(l => l.split('\t'));
  assert.deepEqual(lines.map(l => l.slice(0, 3)), [['23:05:07.040', '1', 'x0 y0'], ['23:05:07.240', '1', 'x1 y0'], ['23:05:07.440', '2', 'none']]);
  assert.equal(lines[1][3].length, 792);
  assert.equal(lines[1][3].slice(0, 6), '00ab00');
  assert.equal(h.text(start + 200 + REPORT_FOR).trimEnd().split('\n').length, 4); // the first one is too old
  assert.equal(h.text(start + 401 + REPORT_FOR), '');
});

test('a camera reports its small picture, or the big one when only that is coming in', () => {
  history('c1s').add(1000, grid([1, 1]), 1);
  history('c1f').add(1200, grid([2, 2]), 2);
  assert.match(motionText('c1', 1300), /\t0000.*/);
  assert.equal(motionText('c1', 1300), history('c1s').text(1300));
  history('c1f').add(20000, grid([2, 2]), 2);
  assert.equal(motionText('c1', 20000), history('c1f').text(20000));
  assert.equal(motionText('none', 0), '');
});

test('reports are saved by camera number, and only the newest 20 stay', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'sw-')), 'motion-reports');
  const save = n => saveMotionReport({ dir, number: 3, text: 'grids\n', version: '0.2.6', now: new Date(Date.UTC(2027, 0, 1, 0, 0, n)) });
  const first = save(0);
  writeFileSync(join(dir, 'notes.txt'), 'mine');
  assert.equal(readFileSync(join(dir, first), 'utf8'), 'SheepWatch 0.2.6 motion report, camera 3\ngrids\n');
  for (let n = 1; n <= KEPT + 2; n++) save(n);
  const files = readdirSync(dir);
  assert.equal(files.length, KEPT + 1);
  assert.ok(files.includes('notes.txt') && !files.includes(first));
  assert.throws(() => saveMotionReport({ dir, number: 1, text: '' }), /no motion report/);
});
