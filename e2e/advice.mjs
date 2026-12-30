// The graphics card message in a real browser, with a made-up app behind the page: node e2e/advice.mjs [output folder].
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, extname } from 'node:path';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const out = process.argv[2] ?? 'out';
mkdirSync(out, { recursive: true });
const { chromium } = createRequire(import.meta.url)('playwright');
const web = join(fileURLToPath(import.meta.url), '../../web');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const path = req.url === '/' ? '/index.html' : req.url;
  try { res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(await readFile(join(web, path))); } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();
for (const locked of [false, true]) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(locked => {
    const cameras = ['Door', 'Hall'].map((name, i) => ({ id: `c${i}`, name, codec: 'H265', recorderId: 'r', big: false }));
    const state = { version: '0.2.0', kiosk: false, locked, pinSet: locked, engine: { installed: true, url: 'ws://127.0.0.1:1/api/ws' }, brands: [], recorders: [], cameras, views: [], viewId: null, perPage: 0, seconds: 15, decoding: 'auto', graphicsLog: [] };
    window.sheepwatch = new Proxy({ state: async () => state, unlock: async () => { state.locked = false; }, decoders: async () => [], lock: async () => {} }, { get: (t, k) => t[k] ?? (async () => null) });
  }, locked);
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForSelector('.tile');
  await page.evaluate(async () => { const { health } = await import('./health.js'); health.lost('c0s', 'decode error', Date.now() - 11000); health.lost('c1s', 'decode error', Date.now() - 11000); });
  await page.waitForTimeout(2500);
  assert.equal(await page.locator('.offer').count(), locked ? 0 : 1);
  if (!locked) assert.match(await page.locator('.offer').innerText(), /H\.265.*Door, Hall/s);
  assert.equal(await page.getByText('Switch to Processor only').count(), 0);
  if (!locked) await page.screenshot({ path: join(out, 'banner.png') });
  await page.mouse.move(10, 10);
  await page.getByRole('button', { name: 'Setup' }).click();
  if (locked) { await page.getByLabel('Setup PIN').fill('1234'); await page.getByRole('button', { name: 'Unlock' }).click(); }
  await page.waitForSelector('select[aria-label="Video decoding"]');
  assert.equal(await page.locator('option[value=processor]').isDisabled(), true);
  assert.equal(await page.locator('.warning').count(), 1);
  await page.locator('.warning').scrollIntoViewIfNeeded();
  if (locked) await page.screenshot({ path: join(out, 'setup.png') });
  assert.deepEqual(errors, []);
  console.log('ok locked=' + locked);
  await page.close();
}
await browser.close(); server.close();
