// Locking the PC: every live picture stops, nothing retries, and the same page and big picture come back.
// Run by hand: node e2e/pc-lock.mjs [web folder]. Needs Playwright and ffmpeg.
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, extname, resolve } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const web = resolve(process.argv[2] ?? join(fileURLToPath(import.meta.url), '../../web'));
const FPS = 30, SECONDS = 90;

// VP9 plays in every Chromium; the player takes whatever type the engine names.
const mp4 = join(mkdtempSync(join(tmpdir(), 'sw-')), 'v.mp4');
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=320x180:rate=${FPS}`, '-t', String(SECONDS + 5),
  '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-g', '20', '-movflags', 'frag_every_frame+empty_moov+default_base_moof', mp4]);
const bytes = readFileSync(mp4);
const boxes = [];
for (let at = 0; at < bytes.length;) { const size = bytes.readUInt32BE(at); boxes.push({ type: bytes.toString('ascii', at + 4, at + 8), data: bytes.subarray(at, at + size) }); at += size; }
const init = Buffer.concat(boxes.filter(b => b.type === 'ftyp' || b.type === 'moov').map(b => b.data));
const frames = boxes.flatMap((b, i) => (b.type === 'moof' ? [Buffer.concat([b.data, boxes[i + 1].data])] : []));

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const path = req.url === '/' ? '/index.html' : req.url;
  try {
    res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(await readFile(join(web, path)));
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const open = new Set(), asked = [];
await page.routeWebSocket(/\/api\/ws/, ws => {
  const src = new URL(ws.url()).searchParams.get('src');
  asked.push(src);
  open.add(ws);
  let timer;
  const gone = () => { clearInterval(timer); open.delete(ws); };
  ws.onClose(() => { gone(); ws.close(); });
  ws.onMessage(() => {
    ws.send(JSON.stringify({ type: 'mse', value: 'video/mp4; codecs="vp09.00.10.08"' }));
    ws.send(init);
    let i = 0;
    timer = setInterval(() => { try { ws.send(frames[i++]); } catch { gone(); } if (i >= frames.length) clearInterval(timer); }, 1000 / FPS);
  });
});
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.evaluate(async () => {
  const { showWall } = await import('./wall.js');
  for (const id of ['empty', 'setup', 'wall']) document.getElementById(id).hidden = id !== 'wall';
  const cameras = [1, 2, 3, 4].map(i => ({ id: `c${i}`, name: `Camera ${i}`, codec: 'H264', big: false, recorderId: 'r' }));
  showWall(document.getElementById('wall'), { cameras, perPage: 2, seconds: 10, url: async (c, q) => `ws://127.0.0.1:1/api/ws?src=${c.id}${q}` });
});
const lock = locked => page.evaluate(async v => (await import('./pc-lock.js')).pc.set(v), locked);
const look = () => page.evaluate(async () => ({
  page: [...document.querySelectorAll('.bar span')].map(n => n.textContent).find(t => t.startsWith('Page')),
  big: !document.querySelector('.big').hidden,
  names: [...document.querySelectorAll('.stage .layer:not(.waiting) .name')].map(n => n.textContent).join(', '),
  videos: document.querySelectorAll('video').length,
  playing: [...document.querySelectorAll('video')].filter(v => !v.paused && v.currentTime > 0).length,
  covers: [...document.querySelectorAll('.stage .cover, .big .cover')].filter(n => !n.hidden).map(n => n.textContent),
  reconnects: (await import('./health.js')).health.read('c3s')?.reconnects,
}));

// Second page, one camera big.
await page.getByRole('button', { name: 'Page forward' }).click();
await page.locator('.stage .layer:not(.waiting) .tile').first().click();
await page.waitForTimeout(6000);
const before = await look();
await lock(true);
await page.waitForTimeout(1000);
const count = asked.length;
await page.waitForTimeout(25000); // longer than a page turn and the freeze and retry times
const locked = await look();
const lockedOpen = open.size;
await page.screenshot({ path: join(tmpdir(), 'sw-pc-locked.png') });
const lockedAsked = asked.length - count;
await lock(false);
await page.waitForTimeout(5000);
const after = await look();
const again = asked.slice(count).sort();
await browser.close();
server.close();
console.log({ before, locked, lockedOpen, lockedAsked, after, again });
assert.deepEqual(errors, []);
assert.ok(before.playing >= 4); // 2 on screen and 2 behind the big one, plus any early-connected next page
assert.equal(locked.videos, 0, 'no video left to hold the screens awake');
assert.equal(lockedOpen, 0);
assert.equal(lockedAsked, 0);
assert.ok(locked.covers.length === 4 && locked.covers.every(t => t === 'Reconnecting'));
for (const r of [locked, after]) assert.deepEqual([r.page, r.big, r.names, r.reconnects], [before.page, true, before.names, before.reconnects]);
assert.ok(after.playing >= 4);
assert.deepEqual(after.covers, []);
assert.deepEqual(again.filter(src => !/^c[12]/.test(src)), ['c3f', 'c3s', 'c3s', 'c4s']);
console.log('ALL PASSED');
