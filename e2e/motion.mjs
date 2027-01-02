// Red boxes around movement, in a real browser: they sit on the picture (not the black bars), never catch a
// click, and go when the grids stop. The grids are made up and handed to the player. Run by hand:
// node e2e/motion.mjs [output folder]. Needs Playwright and ffmpeg.
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, extname } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] ?? 'out';
const web = join(fileURLToPath(import.meta.url), '../../web');
mkdirSync(out, { recursive: true });

const mp4 = join(mkdtempSync(join(tmpdir(), 'sw-')), 'v.mp4');
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10', '-t', '60',
  '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-g', '10', '-movflags', 'frag_every_frame+empty_moov+default_base_moof', mp4]);
const bytes = readFileSync(mp4);
const boxes = [];
for (let at = 0; at < bytes.length;) { const size = bytes.readUInt32BE(at); boxes.push({ type: bytes.toString('ascii', at + 4, at + 8), data: bytes.subarray(at, at + size) }); at += size; }
const init = Buffer.concat(boxes.filter(b => b.type === 'ftyp' || b.type === 'moov').map(b => b.data));
const frames = boxes.flatMap((b, i) => (b.type === 'moof' ? [[b.data, boxes[i + 1].data]] : []));

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const path = req.url === '/' ? '/index.html' : req.url;
  try {
    res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(await readFile(join(web, path)));
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 600 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.routeWebSocket(/\/api\/ws/, ws => {
  let timer = null;
  ws.onMessage(() => {
    ws.send(JSON.stringify({ type: 'mse', value: 'video/mp4; codecs="vp09.00.10.08"' }));
    ws.send(init);
    let i = 0;
    timer = setInterval(() => { if (i < frames.length) ws.send(Buffer.concat(frames[i++])); }, 100);
  });
  ws.onClose(() => clearInterval(timer));
});
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.evaluate(async () => {
  const { showWall } = await import('./wall.js');
  for (const id of ['empty', 'setup', 'wall']) document.getElementById(id).hidden = id !== 'wall';
  const cameras = [1, 2].map(n => ({ id: `c${n}`, name: `Camera ${n}`, codec: 'H264', big: false, recorderId: 'r' }));
  showWall(document.getElementById('wall'), { cameras, saveMotion: async (id, text) => { window.saved = { id, text }; }, url: async (c, q) => `ws://127.0.0.1:1/api/ws?src=${c.id}${q}` });
  // Movement in the top left and bottom right corners, 5 times a second.
  const unit = new Uint8Array(407);
  unit.set([0x15, 0x01, 0x94, 0, 22, 0, 18, 0x8c, 1, 1, 0x8c]);
  for (const cell of [0, 1, 22, 394, 395]) unit[11 + cell] = 7;
  window.grids = setInterval(() => {
    for (const p of document.querySelectorAll('sw-video')) p.onmotion?.(unit, p.video.currentTime + 0.25);
  }, 200);
});
const rects = page.locator('.stage .motion rect');
await rects.nth(3).waitFor({ state: 'attached', timeout: 20000 });
assert.equal(await rects.count(), 4);
// The picture is 16:9 inside a taller tile: the corner boxes reach the picture's corners, not the tile's.
const [a, b] = [await rects.nth(0).boundingBox(), await rects.nth(1).boundingBox()];
const picture = (await page.locator('.stage .tile .picture').first().boundingBox());
const height = Math.min(picture.height, picture.width * 9 / 16), width = height * 16 / 9;
const left = picture.x + (picture.width - width) / 2, top = picture.y + (picture.height - height) / 2;
assert.ok(picture.height > height + 20 || picture.width > width + 20, `there are black bars ${JSON.stringify(picture)}`);
assert.ok(Math.abs(a.x - left) < 3 && Math.abs(a.y - top) < 3, `top left ${JSON.stringify({ a, left, top })}`);
assert.ok(Math.abs(b.x + b.width - left - width) < 3 && Math.abs(b.y + b.height - top - height) < 3, 'bottom right');
await page.screenshot({ path: join(out, 'motion.png') });
// A click on a box still opens the camera, and the big picture has boxes too.
await page.mouse.click(a.x + 3, a.y + 3);
await page.locator('.big .full.ready .motion rect').first().waitFor({ state: 'attached', timeout: 20000 });
await page.screenshot({ path: join(out, 'motion-big.png') });
await page.keyboard.press('Escape');
// Details can save the camera's grids.
await page.locator('.stage .tile').first().click({ button: 'right' });
await page.getByRole('button', { name: 'Save motion report' }).click();
await page.getByText('Saved', { exact: true }).waitFor();
const saved = await page.evaluate(() => window.saved);
assert.equal(saved.id, 'c1');
assert.match(saved.text, /\tx0-1 y0-1/);
assert.doesNotMatch(saved.text, /Camera 1|127\.0\.0\.1/);
await page.screenshot({ path: join(out, 'motion-report.png') });
await page.getByRole('button', { name: 'Close' }).click();
await page.evaluate(() => clearInterval(window.grids));
await page.waitForTimeout(1200);
assert.equal(await page.locator('.motion rect').count(), 0, 'gone without new grids');
assert.deepEqual(errors, []);
console.log('ok');
await browser.close();
server.close();
process.exit(0);
