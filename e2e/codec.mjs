// A camera saved as H.265 that now plays H.264 is saved as H.264, once, and only for the small picture, in a
// real browser. Run by hand: node e2e/codec.mjs [web folder]. Needs Playwright and ffmpeg.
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

// Not every Chromium plays H.264, so the video is VP9 and only the engine's words say avc1.
const mp4 = join(mkdtempSync(join(tmpdir(), 'sw-')), 'v.mp4');
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10', '-t', '20',
  '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-g', '20', '-movflags', 'frag_every_frame+empty_moov+default_base_moof', mp4]);
const video = readFileSync(mp4);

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
await page.addInitScript(() => {
  const real = MediaSource.prototype.addSourceBuffer;
  MediaSource.prototype.addSourceBuffer = function () { return real.call(this, 'video/mp4; codecs="vp09.00.10.08"'); };
});
await page.routeWebSocket(/\/api\/ws/, ws => {
  ws.onMessage(() => {
    ws.send(JSON.stringify({ type: 'mse', value: 'video/mp4; codecs="avc1.640029"' }));
    ws.send(video);
  });
});
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.evaluate(async () => {
  const { showWall } = await import('./wall.js');
  const { health } = await import('./health.js');
  window.saved = [];
  health.onCodec = (id, codec) => window.saved.push(`${id} ${codec}`);
  document.querySelector('#empty').hidden = true;
  document.querySelector('#wall').hidden = false;
  showWall(document.querySelector('#wall'), { cameras: [{ id: 'a', name: 'Door', codec: 'H265' }, { id: 'b', name: 'Hall', codec: 'H264' }], url: async (c, q) => `ws://127.0.0.1:1/api/ws?src=${c.id}${q}` });
});
await page.waitForTimeout(5000);
await page.locator('.tile').first().click(); // big: a second small player and a full one
await page.waitForTimeout(3000);
assert.deepEqual(await page.evaluate(() => window.saved), ['a H264']);
assert.deepEqual(errors, []);
console.log('ok codec');
await browser.close();
server.close();
