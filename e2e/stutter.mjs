// 39 pretend cameras whose video arrives late and unevenly, in a real browser. No stops are allowed after
// the first 5 s. Run by hand: node e2e/stutter.mjs [output folder] [web folder]. Needs Playwright and ffmpeg.
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, extname, resolve } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] ?? 'out';
const web = resolve(process.argv[3] ?? join(fileURLToPath(import.meta.url), '../../web'));
const CAMERAS = 39, FPS = 10, SECONDS = 40, LATE = 700;
mkdirSync(out, { recursive: true });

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
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
let seed = 11;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
await page.routeWebSocket(/\/api\/ws/, ws => {
  ws.onMessage(() => {
    ws.send(JSON.stringify({ type: 'mse', value: 'video/mp4; codecs="vp09.00.10.08"' }));
    ws.send(init);
    const start = Date.now();
    let arrives = 0, i = 0;
    const next = () => {
      if (i >= frames.length) return;
      // Each frame up to LATE ms late, still in order, like a busy network.
      arrives = Math.max(arrives, i * (1000 / FPS) + random() * LATE);
      setTimeout(() => { try { ws.send(frames[i++]); next(); } catch { /* closed */ } }, Math.max(0, start + arrives - Date.now()));
    };
    next();
  });
});
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.evaluate(async n => {
  const { showWall } = await import('./wall.js');
  for (const id of ['empty', 'setup', 'wall']) document.getElementById(id).hidden = id !== 'wall';
  const cameras = Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, name: `Camera ${i + 1}`, codec: 'H264', big: false, recorderId: 'r' }));
  window.stops = [];
  window.started = performance.now();
  document.addEventListener('waiting', e => { if (e.target.currentTime > 0 && !e.target.seeking) window.stops.push(performance.now() - window.started); }, true);
  showWall(document.getElementById('wall'), { cameras, url: async (c, q) => `ws://127.0.0.1:1/api/ws?src=${c.id}${q}` });
}, CAMERAS);
await page.waitForTimeout(SECONDS * 1000);
const result = await page.evaluate(() => ({
  late: window.stops.filter(t => t > 5000).length,
  behind: [...document.querySelectorAll('video')].map(v => (v.buffered.length ? v.buffered.end(v.buffered.length - 1) - v.currentTime : -1)),
  played: [...document.querySelectorAll('video')].map(v => v.currentTime),
}));
console.log(`stops after 5 s: ${result.late}; behind live ${Math.min(...result.behind).toFixed(2)} to ${Math.max(...result.behind).toFixed(2)} s; played ${Math.min(...result.played).toFixed(1)} s or more`);
await page.screenshot({ path: join(out, 'stutter-39.png') });
if (!process.argv[3]) {
  await page.locator('.layer:not(.waiting) .tile').first().click({ button: 'right' });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(out, 'details.png') });
  console.log((await page.locator('dialog').innerText()).replace(/\n/g, ' | '));
}
assert.deepEqual(errors, []);
assert.equal(result.played.length, CAMERAS);
await browser.close();
server.close();
assert.equal(result.late, 0);
