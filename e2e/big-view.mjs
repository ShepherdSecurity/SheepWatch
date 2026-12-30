// Opening a camera big and going back must leave its health reading alone (the big view has a second small
// player for the same camera). Run by hand: node e2e/big-view.mjs [web folder]. Needs Playwright and ffmpeg.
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
const FPS = 30, SECONDS = 40;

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
await page.routeWebSocket(/\/api\/ws/, ws => {
  ws.onMessage(() => {
    ws.send(JSON.stringify({ type: 'mse', value: 'video/mp4; codecs="vp09.00.10.08"' }));
    ws.send(init);
    let i = 0;
    const timer = setInterval(() => { try { ws.send(frames[i++]); } catch { clearInterval(timer); } if (i >= frames.length) clearInterval(timer); }, 1000 / FPS);
  });
});
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.evaluate(async () => {
  const { showWall } = await import('./wall.js');
  for (const id of ['empty', 'setup', 'wall']) document.getElementById(id).hidden = id !== 'wall';
  const cameras = [1, 2].map(i => ({ id: `c${i}`, name: `Camera ${i}`, codec: 'H264', big: false, recorderId: 'r' }));
  showWall(document.getElementById('wall'), { cameras, url: async (c, q) => `ws://127.0.0.1:1/api/ws?src=${c.id}${q}` });
});
const read = () => page.evaluate(async () => (await import('./health.js')).health.read('c1s'));
/** The highest fps and drop count seen over some seconds. */
async function watch(seconds) {
  let fps = 0, low = Infinity, dropped = 0;
  for (let s = 0; s < seconds * 2; s++) {
    await page.waitForTimeout(500);
    const r = await read();
    fps = Math.max(fps, r.fps ?? 0); low = Math.min(low, r.fps ?? 0); dropped = r.dropped;
  }
  return { fps: Math.round(fps), low: Math.round(low), dropped };
}
await page.waitForTimeout(10000);
const before = await watch(3);
await page.click('.tile');
const big = await watch(8);
await page.keyboard.press('Escape');
const after = await watch(5);
await browser.close();
server.close();
console.log({ before, big, after });
assert.deepEqual(errors, []);
for (const [name, r] of Object.entries({ big, after })) {
  assert.ok(r.fps < FPS * 1.5 && r.low > FPS * 0.5, `${name}: frames per second ${r.low} to ${r.fps}`);
  assert.ok(r.dropped <= before.dropped + 20, `${name}: dropped went from ${before.dropped} to ${r.dropped}`);
}
console.log('ALL PASSED');
