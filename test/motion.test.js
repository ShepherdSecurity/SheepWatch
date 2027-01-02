import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GRID_LAG, Motion, boxLayer, boxesIn, onTick, readGrid } from '../web/motion.js';
import { blankExtras } from '../web/h265-extras.js';
import { Health, describeReading } from '../web/health.js';

// Made-up grids only.
const HEADER = [0x15, 0x01, 0x94, 0x00, 0x16, 0x00, 0x12, 0x8c, 0x01, 0x01, 0x8c];
const grid = (...moving) => {
  const cells = new Uint8Array(396);
  for (const [x, y, strength = 1] of moving) cells[y * 22 + x] = strength;
  return cells;
};
const unit = cells => Uint8Array.from([...HEADER, ...cells]);
const near = (got, want) => got.forEach((b, i) => {
  for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(b[k] - want[i][k]) < 1e-9, `box ${i} ${k}: ${b[k]} not ${want[i][k]}`);
});
const cellBox = (x, y, w, h) => ({ x: x / 22, y: y / 18, w: w / 22, h: h / 18 });

test('the grid is read right at all four corners, with room kept inside the picture', () => {
  const cells = readGrid(unit(grid([0, 0], [21, 0, 0xff], [0, 17, 3], [21, 17, 0x7f])));
  assert.equal(cells.length, 396);
  near(boxesIn(cells), [cellBox(0, 0, 1.5, 1.5), cellBox(20.5, 0, 1.5, 1.5), cellBox(0, 16.5, 1.5, 1.5), cellBox(20.5, 16.5, 1.5, 1.5)]);
  assert.deepEqual(boxesIn(grid()), []);
});

test('a wrong length or header is ignored', () => {
  const good = unit(grid([1, 1]));
  assert.ok(readGrid(good));
  assert.equal(readGrid(good.slice(0, -1)), null);
  assert.equal(readGrid(Uint8Array.from([...good, 0])), null);
  for (const at of [0, 1, 3, 4, 5, 6, 9, 10]) {
    const bad = good.slice();
    bad[at] ^= 1;
    assert.equal(readGrid(bad), null, `byte ${at}`);
  }
});

test('touching cells join, corners too, and separate ones do not', () => {
  near(boxesIn(grid([5, 5], [6, 6], [7, 6])), [cellBox(4.5, 4.5, 4, 3)]);
  assert.equal(boxesIn(grid([5, 5], [7, 5])).length, 2);
  assert.equal(boxesIn(grid([5, 5], [5, 7])).length, 2);
  assert.equal(boxesIn(grid([21, 3], [0, 4])).length, 2); // the end of a row doesn't touch the next one
});

const u32 = n => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const box = (name, body) => [...u32(8 + body.length), ...Buffer.from(name), ...body];
const moof = (ticks, version = 1) => box('moof', [...box('mfhd', [0, 0, 0, 0, 0, 0, 0, 1]),
  ...box('traf', [...box('tfhd', [0, 0, 0, 0, 0, 0, 0, 1]), ...box('tfdt', [version, 0, 0, 0, ...(version ? u32(0) : []), ...u32(ticks)])])]);
const mdat = bytes => box('mdat', [...u32(bytes.length), ...bytes]);

test('the grid is handed over with its piece\'s time, and still blanked before the decoder', () => {
  for (const version of [0, 1]) {
    const data = Uint8Array.from([...moof(270000, version), ...mdat(unit(grid([2, 3])))]);
    const got = [];
    blankExtras(data.buffer, (u, time) => got.push([readGrid(u), time]));
    assert.deepEqual(got, [[grid([2, 3]), 3]]);
    assert.ok(data.slice(-405).every(b => b === 0xff), 'blanked');
  }
});

test('a grid shows when the picture 0.2 s before it is on screen, and is gone after 0.5 s', () => {
  const m = new Motion(), cells = grid([1, 1]), next = grid([2, 2]);
  m.add(10, cells);
  m.add(10.2, next);
  assert.equal(m.current(10 - GRID_LAG - 0.01, 0), null);
  assert.equal(m.current(10 - GRID_LAG, 10), cells);
  assert.equal(m.current(10, 200), next);
  assert.equal(m.current(10.4, 400), next);
  assert.equal(m.current(10.6, 600), null);
});

test('a picture that stops moving loses its boxes', () => {
  const m = new Motion(), cells = grid([1, 1]);
  m.add(10, cells);
  m.add(10.2, grid([1, 1]));
  assert.equal(m.current(9.9, 1000), cells);
  assert.equal(m.current(9.9, 1400), cells);
  assert.equal(m.current(9.9, 1600), null);
});

// Enough of a page for the layer.
class Node {
  children = []; attributes = {}; parent = null;
  setAttribute(k, v) { this.attributes[k] = v; }
  append(c) { c.parent = this; this.children.push(c); }
  replaceChildren(...c) { this.children = c; this.drawn = (this.drawn ?? 0) + 1; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
}

test('boxes are placed in the picture\'s own size, so black bars fit like the video, and only redrawn on change', t => {
  globalThis.document = { createElementNS: () => new Node() };
  t.after(() => delete globalThis.document);
  const picture = new Node(), video = { videoWidth: 0, videoHeight: 0 }, layer = boxLayer(picture, video);
  const cells = grid([11, 9]);
  layer.draw(cells);
  assert.equal(picture.children.length, 0, 'no size yet');
  Object.assign(video, { videoWidth: 2200, videoHeight: 1800 });
  layer.draw(cells);
  const svg = picture.children[0];
  assert.equal(svg.attributes.viewBox, '0 0 2200 1800'); // preserveAspectRatio then matches object-fit: contain
  const { x, y, width, height } = svg.children[0].attributes;
  for (const [got, want] of [[x, 1050], [y, 850], [width, 200], [height, 200]]) assert.ok(Math.abs(got - want) < 1e-6);
  layer.draw(cells);
  layer.draw(grid([11, 9])); // another grid with the same movement
  assert.equal(svg.drawn, 1);
  layer.draw(null);
  assert.equal(svg.children.length, 0);
  layer.remove();
  assert.equal(picture.children.length, 0);
});

test('one clock serves every picture and stops with the last', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let a = 0, b = 0;
  const stopA = onTick(() => a++), stopB = onTick(() => b++);
  t.mock.timers.tick(100);
  stopA();
  t.mock.timers.tick(100);
  stopB();
  t.mock.timers.tick(100);
  assert.deepEqual([a, b], [2, 4]);
});

test('Details says whether a camera sends boxes', () => {
  const h = new Health();
  const line = (key, codec) => {
    h.sample(key, { codec, frames: 1, dropped: 0 }, 1000);
    return describeReading(h.read(key)).find(([k]) => k === 'Motion boxes')[1];
  };
  assert.equal(line('as', 'H264'), 'Needs H.265');
  assert.equal(line('bs', 'H265'), "This camera doesn't send them");
  h.motion('cs');
  assert.equal(line('cs', 'H265'), 'Yes');
  assert.equal(line('cf', 'H265'), 'Yes'); // the big picture uses the small stream's
});

test('the switch is on by default, saved, and goes with a backup', async () => {
  const { Recorders } = await import('../desktop/recorders.js');
  const file = join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json');
  const make = () => new Recorders({ file, safeStorage: {}, changed: async () => {} });
  assert.equal(make().view().motionBoxes, true);
  make().setMotionBoxes(false);
  assert.equal(make().view().motionBoxes, false);
  assert.equal(make().exportData().motionBoxes, false);
  make().setMotionBoxes(true);
  await make().importData({ sheepwatch: 1, recorders: [], cameras: [], views: [], motionBoxes: false });
  assert.equal(make().view().motionBoxes, false);
});
