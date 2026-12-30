import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyArrangement, layoutOf, movePage, neighbor, toggleLarge, trade, viewList } from '../web/arrange.js';
import { computeLayout, makePages } from '../web/grid-math.js';
import { Recorders } from '../desktop/recorders.js';
import { loadConfig, saveConfig } from '../desktop/config-store.js';

const cams = (ids = 'abcdef', big = '') => [...ids].map(id => ({ id, name: id, big: big.includes(id) }));
const order = list => list.map(c => c.id).join('');
const shown = (list, perPage) => makePages(list, perPage).map(order);

test('two cameras trade places on a page, and the size stays with the spot', () => {
  const list = cams('abcdef', 'a');
  const out = trade(list, 'a', 'c');
  assert.equal(order(out), 'cbadef');
  assert.deepEqual(layoutOf(out).large, ['c']);
  assert.equal(trade(list, 'a', 'a'), list);
  assert.equal(trade(list, 'a', 'gone'), list);
});

test('a trade across pages moves nothing else, even with larger cameras', () => {
  const list = cams('abcdef', 'ce');
  assert.deepEqual(shown(list, 3), ['cab', 'edf']);
  assert.deepEqual(shown(trade(list, 'a', 'f'), 3), ['cfb', 'eda']);
  assert.deepEqual(shown(trade(list, 'c', 'd'), 3), ['dab', 'ecf']);
});

test('moving to another page trades with the same spot there', () => {
  const r = movePage(cams('abcde'), 3, 'c', 1);
  assert.deepEqual([r.page, shown(r.list, 3)], [1, ['abe', 'dc']]); // the short page's last spot
  const back = movePage(cams('abcde'), 3, 'a', -1);
  assert.deepEqual([back.page, order(back.list)], [1, 'dbcae']);
  assert.equal(movePage(cams('abc'), 0, 'a', 1).page, 0);
});

test('larger and normal size', () => {
  const list = toggleLarge(cams('abc'), 'c');
  assert.deepEqual(shown(list, 0), ['cab']);
  assert.deepEqual(layoutOf(toggleLarge(list, 'c')).large, []);
});

test('arrow keys go to the next spot, and stop at the edge', () => {
  const { tiles } = computeLayout(4, 16 / 9);
  assert.deepEqual(['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].map(k => neighbor(tiles, 0, k)), [1, 2, -1, -1]);
  const large = computeLayout(6, 16 / 9, 1).tiles;
  assert.ok(neighbor(large, 0, 'ArrowRight') > 0);
  assert.equal(neighbor(large, 0, 'ArrowLeft'), -1);
});

test('each view keeps its own arrangement; a new camera goes to the end', () => {
  const data = { cameras: cams('abcd', 'b'), views: [{ id: 'v', cameras: ['a', 'b', 'c'] }, { id: 'w', cameras: ['c', 'd'] }] };
  applyArrangement(data, 'v', { order: ['c', 'b', 'a'], large: ['a'] });
  assert.equal(order(viewList(data.cameras, data.views[0])), 'cba');
  assert.equal(order(data.cameras), 'abcd');
  applyArrangement(data, null, { order: ['d', 'c', 'b', 'a'], large: ['d'] });
  assert.equal(order(data.cameras), 'dcba');
  assert.equal(order(viewList(data.cameras, data.views[0])), 'cba');
  assert.equal(order(viewList(data.cameras, data.views[1])), 'cd', 'a view never arranged stays as it was');
  data.cameras.push({ id: 'e', name: 'e', big: false });
  data.views[0].cameras.push('e');
  assert.equal(order(viewList(data.cameras, data.views[0])), 'cbae');
  assert.deepEqual(layoutOf(viewList(data.cameras, data.views[0])).large, ['a']);
});

test('arrangements are saved without restarting the engine, carried in backups, and cleaned up', async () => {
  const storage = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => String(b) };
  const file = join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json');
  let restarts = 0;
  const r = new Recorders({ file, safeStorage: storage, changed: async () => { restarts++; } });
  for (const n of ['A', 'B', 'C']) await r.addByAddress({ name: n, full: `rtsp://192.0.2.9/${n}` });
  const [a, b, c] = r.view().cameras.map(x => x.id);
  const view = r.saveView({ name: 'Lot', cameras: [a, b, c] });
  // A settings file from before arrangements keeps its order.
  const old = loadConfig(file).config;
  assert.equal(old.views[0].layout, undefined);
  saveConfig(file, old);
  assert.deepEqual(viewList(r.view().cameras, r.view().views[0]).map(x => x.id), [a, b, c]);
  restarts = 0;
  r.arrange(view, { order: [c, b, a, 'nonsense', c], large: [b, 'nonsense'] });
  r.arrange(null, { order: [b, a, c], large: [a] });
  r.arrange(null, null);
  assert.equal(restarts, 0);
  assert.deepEqual(r.view().views[0].layout, { order: [c, b, a], large: [b] });
  assert.deepEqual(r.view().cameras.map(x => [x.id, x.big]), [[b, false], [a, true], [c, false]]);
  assert.ok(loadConfig(file).config.cameras.every(x => x.full), 'addresses are kept');
  r.saveView({ id: view, name: 'Parking lot', cameras: [a, b, c] });
  assert.deepEqual(r.view().views[0].layout.order, [c, b, a]);
  const other = new Recorders({ file: join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json'), safeStorage: storage });
  await other.importData(JSON.parse(JSON.stringify(r.exportData())));
  assert.deepEqual(other.view().views[0].layout, { order: [c, b, a], large: [b] });
  await r.removeCamera(b);
  assert.deepEqual(r.view().views[0].layout, { order: [c, a], large: [] });
});
