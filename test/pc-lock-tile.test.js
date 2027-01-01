// The real tile with a stand-in page and player: what locking the PC does to a live picture.
import test from 'node:test';
import assert from 'node:assert/strict';

class Node {
  constructor(tag = 'div') {
    Object.assign(this, { tag, children: [], parent: null, style: {}, className: '', textContent: '', hidden: false });
    this.classList = { toggle: () => {}, add: () => {}, contains: () => false };
  }
  append(...nodes) { for (const n of nodes) if (n instanceof Node) { n.parent = this; this.children.push(n); } }
  prepend(n) { n.parent = this; this.children.unshift(n); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
  addEventListener() {}
  setAttribute() {}
  closest() { return null; }
  getContext() { return { drawImage() {}, fillRect() {}, fillText() {} }; }
}

const connected = new Set(); // players with a stream open
let PlayerElement;
globalThis.HTMLElement = class extends Node {};
globalThis.customElements = { define: (_name, c) => { PlayerElement = c; } };
globalThis.window = {};
globalThis.document = { hidden: false, createElement: tag => (tag === 'sw-video' ? new PlayerElement() : new Node(tag)) };
// The parts of go2rtc's player that the tile uses.
const { VideoRTC } = await import('../web/player/video-rtc.js');
Object.defineProperty(VideoRTC.prototype, 'src', { set() { this.oninit(); connected.add(this); } });
VideoRTC.prototype.oninit = function () {
  this.video = Object.assign(new Node('video'), { currentTime: 0, videoWidth: 640, videoHeight: 360, buffered: { length: 0 }, paused: false, getVideoPlaybackQuality: () => ({ totalVideoFrames: 0, droppedVideoFrames: 0 }) });
  this.append(this.video);
};
VideoRTC.prototype.ondisconnect = function () { connected.delete(this); };

const { makeTile } = await import('../web/tile.js');
const { health } = await import('../web/health.js');
const { pc } = await import('../web/pc-lock.js');

const flush = () => new Promise(r => setImmediate(r));
const camera = id => ({ id, name: id, codec: 'H264', recorderId: 'r' });
const cover = t => t.node.children[1];
async function run(t, ms) {
  for (let at = 0; at < ms; at += 500) { t.mock.timers.tick(500); await flush(); }
}
const playing = () => { for (const p of connected) p.video.currentTime += 1; };

test('lock stops every picture without retries or errors, and unlock brings the same ones back', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  let asked = 0;
  const tiles = ['a', 'b'].map(id => makeTile(camera(id), { url: async () => { asked++; return `ws://x/${id}`; } }));
  t.after(() => tiles.forEach(x => x.stop()));
  await run(t, 500);
  playing();
  await run(t, 500);
  assert.equal(connected.size, 2);
  assert.equal(cover(tiles[0]).hidden, true);
  const before = health.read('as').reconnects;

  pc.set(true);
  pc.set(true);
  assert.equal(connected.size, 0, 'no video is playing');
  assert.equal(health.live.size, 0);
  await run(t, 10 * 60 * 1000);
  assert.equal(connected.size, 0);
  assert.equal(asked, 2, 'no reconnecting while locked');
  assert.equal(health.read('as').reconnects, before);
  assert.equal(health.read('as').frozen, false);
  // The last picture, greyed, with words over it.
  assert.equal(tiles[0].node.children[0].children[0].className, 'last-frame');
  assert.deepEqual([cover(tiles[0]).hidden, cover(tiles[0]).textContent], [false, 'Reconnecting']);

  pc.set(false);
  pc.set(false);
  await run(t, 500);
  assert.equal(connected.size, 2);
  assert.equal(asked, 4);
  assert.equal(cover(tiles[0]).textContent, 'Reconnecting', 'grey until it moves');
  assert.equal(cover(tiles[0]).hidden, false);
  playing();
  await run(t, 500);
  assert.equal(cover(tiles[0]).hidden, true);
});

test('a picture made while locked waits for unlock', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  connected.clear();
  pc.set(true);
  let asked = 0;
  const tile = makeTile(camera('c'), { url: async () => { asked++; return 'ws://x/c'; }, delay: 100 });
  t.after(() => { tile.stop(); pc.set(false); });
  await run(t, 60000);
  assert.equal(asked, 0);
  assert.equal(connected.size, 0);
  pc.set(false);
  await run(t, 500);
  assert.equal(connected.size, 1);
});

test('a lock while the address is still being asked for connects nothing', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  connected.clear();
  let answer;
  const tile = makeTile(camera('d'), { url: () => new Promise(r => { answer = r; }) });
  t.after(() => { tile.stop(); pc.set(false); });
  await run(t, 500);
  pc.set(true);
  answer('ws://x/d');
  await flush();
  assert.equal(connected.size, 0);
});

test('boxes come from a live picture only, and switched off draws nothing', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const drawn = [];
  document.createElementNS = (_, tag) => Object.assign(new Node(tag), { setAttribute() {} });
  const unit = Uint8Array.from([0x15, 0x01, 0x94, 0, 22, 0, 18, 0x8c, 1, 1, 0x8c, ...new Uint8Array(396).fill(1)]);
  for (const motionBoxes of [true, false]) {
    const tile = makeTile(camera(`m${motionBoxes}`), { url: async () => 'ws://x/m', motionBoxes });
    t.after(() => tile.stop());
    await run(t, 500);
    const [p] = [...connected].slice(-1);
    p.onmotion(unit, 1.5);
    p.onmotion(unit, 1.9);
    p.video.currentTime = 1.5;
    await run(t, 500);
    assert.equal(cover(tile).hidden, true);
    p.video.currentTime = 1.6;
    t.mock.timers.tick(50);
    assert.ok(tile.motion(), 'live');
    const picture = tile.node.children[0];
    drawn.push(picture.children.some(c => c.tag === 'svg'));
    pc.set(true);
    assert.equal(tile.motion(), null);
    assert.equal(picture.children.some(c => c.tag === 'svg'), false);
    pc.set(false);
    tile.stop();
  }
  assert.deepEqual(drawn, [true, false]);
});
