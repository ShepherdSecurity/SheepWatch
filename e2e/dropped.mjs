// 8 pretend 30 fps cameras in a real browser, delivered steadily, unevenly, then with hiccups, counting dropped
// frames. Allowed in 30 s: steady 0, uneven under 5, hiccups under 20 (one or two a stop; the old catch-up
// dropped 24 to 116), and never more than about 5 s behind live. Run by hand:
// node e2e/dropped.mjs [web folder]. Needs Playwright and ffmpeg.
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
const CAMERAS = 8, FPS = 30, WARM = 10, MEASURE = 30, SECONDS = WARM + MEASURE;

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

async function run(late, hiccup = 0) {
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
        // Each frame up to `late` ms late, still in order, like a busy network.
        // Now and then (about every 5 s) the camera holds back for up to `hiccup` ms and then sends it all.
        const held = hiccup && random() < 1 / (5 * FPS) ? random() * hiccup : 0;
        arrives = Math.max(arrives, i * (1000 / FPS) + random() * late + held);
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
    showWall(document.getElementById('wall'), { cameras, url: async (c, q) => `ws://127.0.0.1:1/api/ws?src=${c.id}${q}` });
  }, CAMERAS);
  await page.waitForTimeout(WARM * 1000);
  const dropped = () => page.evaluate(() => [...document.querySelectorAll('video')].map(v => v.getVideoPlaybackQuality().droppedVideoFrames));
  const before = await dropped();
  let behind = 0, catching = 0, samples = 0;
  for (let s = 0; s < MEASURE * 2; s++) {
    await page.waitForTimeout(500);
    for (const [gap, rate] of await page.evaluate(() => [...document.querySelectorAll('video')].map(v => [v.buffered.end(v.buffered.length - 1) - v.currentTime, v.playbackRate]))) {
      behind = Math.max(behind, gap);
      catching += rate > 1;
      samples++;
    }
  }
  const lost = (await dropped()).map((n, i) => n - before[i]);
  const read = await page.evaluate(async () => {
    const { health } = await import('./health.js');
    return [...health.live].map(k => health.read(k)).map(r => ({ run: r.longestRun, catching: r.catching, arrival: r.arrival }));
  });
  const result = { late, hiccup, dropped: lost.reduce((a, b) => a + b, 0), behind: +behind.toFixed(2), catching: +(catching / samples).toFixed(2), cameras: lost.length };
  console.log(JSON.stringify(result), JSON.stringify(read.slice(0, 3)));
  assert.deepEqual(errors, []);
  assert.equal(lost.length, CAMERAS);
  await page.close();
  return result;
}

const steady = await run(0);
const uneven = await run(700);
const hiccups = await run(700, 2000);
await browser.close();
server.close();
assert.equal(steady.dropped, 0);
assert.ok(uneven.dropped < 5, `${uneven.dropped} dropped`);
assert.ok(hiccups.dropped < 20, `${hiccups.dropped} dropped with hiccups`);
assert.ok(Math.max(steady.behind, uneven.behind, hiccups.behind) <= 5.2);
