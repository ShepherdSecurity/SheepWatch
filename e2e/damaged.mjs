// Pictures whose video is damaged, in a real browser: the error is counted, the last picture stays up greyed
// with "Reconnecting", and it comes back. Run by hand: node e2e/damaged.mjs [output folder]. Needs Playwright
// and ffmpeg.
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
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const connections = {};
await page.routeWebSocket(/\/api\/ws/, ws => {
  const src = new URL(ws.url()).searchParams.get('src');
  const nth = (connections[src] = (connections[src] ?? 0) + 1);
  ws.onMessage(() => {
    ws.send(JSON.stringify({ type: 'mse', value: 'video/mp4; codecs="vp09.00.10.08"' }));
    ws.send(init);
    let i = 0, timer = null;
    const send = () => {
      const [moof, mdat] = frames[i++];
      let data = mdat;
      // The first connection goes bad after 6 s.
      if (nth === 1 && i > 60) { data = Buffer.from(mdat); data.fill(0xff, 8); }
      try { ws.send(Buffer.concat([moof, data])); } catch { clearInterval(timer); }
    };
    // The second is slow to start, so the old picture can be seen.
    const wait = setTimeout(() => { timer = setInterval(send, 100); }, nth === 1 ? 0 : 3000);
    ws.onClose(() => { clearTimeout(wait); clearInterval(timer); });
  });
});
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.evaluate(async () => {
  const { showWall } = await import('./wall.js');
  const { health } = await import('./health.js');
  window.health = health;
  window.errors = 0;
  health.onDecodeError = () => window.errors++;
  for (const id of ['empty', 'setup', 'wall']) document.getElementById(id).hidden = id !== 'wall';
  const cameras = [1, 2].map(n => ({ id: `c${n}`, name: `Camera ${n}`, codec: 'H264', big: false, recorderId: 'r' }));
  showWall(document.getElementById('wall'), { cameras, url: async (c, q) => `ws://127.0.0.1:1/api/ws?src=${c.id}${q}` });
});
const still = page.locator('.tile .last-frame').first();
await still.waitFor({ timeout: 20000 });
assert.equal(await page.locator('.tile .cover').first().innerText(), 'Reconnecting');
assert.ok(await still.evaluate(c => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 !== 3 && v > 0)), 'the last picture is kept, not black');
await page.screenshot({ path: join(out, 'reconnecting.png') });
// Polled from here: the page's security policy doesn't let Playwright's waitForFunction run in it.
const back = () => page.evaluate(() => !document.querySelector('.last-frame') && [...document.querySelectorAll('.cover')].every(c => c.hidden));
for (let i = 0; !(await back()); i++) { assert.ok(i < 100, 'both pictures come back'); await page.waitForTimeout(200); }
await page.screenshot({ path: join(out, 'back.png') });
const read = await page.evaluate(() => window.health.read('c1s'));
assert.ok(read.decodeErrors >= 1, 'the error is counted');
assert.equal(connections.c1s, 2, 'one reconnect, no loop');
assert.ok(await page.evaluate(() => window.errors >= 2), 'each decode error is reported for the log');
assert.equal(await page.evaluate(() => window.health.trouble.tick(Date.now())), false, 'back within 10 s: only logged');
assert.deepEqual(errors, []);
console.log(`ok: ${read.reasons}; connections ${JSON.stringify(connections)}`);
await browser.close();
server.close();
process.exit(0);
