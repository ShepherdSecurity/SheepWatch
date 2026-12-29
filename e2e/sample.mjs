// Sample mode in a real browser: node e2e/sample.mjs [output folder]. Needs Playwright.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, extname } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const web = join(fileURLToPath(import.meta.url), '../../web');
const out = process.argv[2] ?? 'out';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const path = req.url === '/' ? '/index.html' : req.url;
  try {
    const body = await readFile(join(web, path));
    res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();
for (const [width, height] of [[1920, 1080], [3840, 2160], [1366, 768]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.click('#sample');
  await page.waitForTimeout(500);
  const boxes = () => page.locator('.layer:not(.waiting) .tile').evaluateAll(ts => ts.map(t => t.getBoundingClientRect().toJSON()));
  let b = await boxes();
  assert.equal(b.length, 39);
  assert.ok(b.every(r => r.width > 0 && r.right <= width + 1 && r.bottom <= height + 1));
  await page.screenshot({ path: join(out, `sample-39-${width}.png`) });
  await page.mouse.move(10, 10);
  for (let i = 0; i < 27; i++) await page.getByRole('button', { name: 'Show fewer' }).click();
  b = await boxes();
  assert.equal(b.length, 12);
  await page.getByRole('button', { name: 'Page forward' }).click();
  await page.locator('.layer:not(.waiting) .tile').first().click();
  assert.equal(await page.locator('.big').isVisible(), true);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.big').isVisible(), false);
  await page.mouse.move(20, 20);
  await page.screenshot({ path: join(out, `sample-12-${width}.png`) });
  assert.deepEqual(errors, []);
  console.log(`${width}x${height} ok`);
  await page.close();
}
await browser.close();
server.close();
