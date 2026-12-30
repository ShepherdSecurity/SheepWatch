import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { replaySpan, askReplay, WHY } from '../desktop/replay.js';
import { brandById } from '../desktop/brands.js';
import { Recorders } from '../desktop/recorders.js';
import { fakeRecorder } from './fake-recorder.js';

const NOW = 1_800_000_000_500;
const uniview = brandById('uniview');

test('the replay address holds Unix seconds', () => {
  assert.equal(uniview.replay(3, 1700000000, 1700000060), '/c3/b1700000000/e1700000060/replay/');
  assert.deepEqual(replaySpan(NOW, 60), { begin: 1_799_999_940, end: 1_800_000_000 });
  assert.deepEqual(replaySpan(NOW, 300, 60), { begin: 1_799_999_700, end: 1_799_999_760 });
  assert.equal(replaySpan(NOW, 30, 600).end, 1_800_000_000, 'never into the future');
});

test('a span across the hour the clocks change is still the length asked for', () => {
  for (const change of ['2026-03-08T08:00:30Z', '2026-11-01T07:00:30Z']) {
    const span = replaySpan(Date.parse(change), 60);
    assert.equal(span.end - span.begin, 60);
    assert.equal(span.end, Date.parse(change) / 1000);
  }
});

test('each answer from the recorder gets its own message', async () => {
  const path = n => uniview.replay(n, 100, 160);
  const rec = await fakeRecorder({ paths: [path(1)], forbid: [path(2)] });
  const ask = (channel, more = {}) => askReplay({ host: '127.0.0.1', port: rec.port, user: 'view', password: 'secret', brand: uniview, channel, begin: 100, end: 160, ...more });
  const good = await ask(1);
  assert.deepEqual([good.ok, good.codec], [true, 'H264']);
  assert.ok(good.url.endsWith(`${path(1)}#media=video#backchannel=0`));
  assert.equal((await ask(2)).message, WHY.allowed);
  assert.equal((await ask(9)).message, WHY.nothing);
  const bad = await ask(1, { password: 'wrong' });
  assert.deepEqual([bad.message, bad.refused, rec.log.refused], [WHY.password, true, 1]);
  assert.equal((await ask(1, { brand: brandById('dahua') })).message, WHY.brand);
  assert.equal((await ask(1, { describe: async () => ({ result: 'empty', status: 453 }) })).message, WHY.busy);
  rec.close();
  assert.equal((await ask(1)).message, WHY.unreachable);
});

test('a refused password is not tried again, and the page never gets it', async () => {
  const storage = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => String(b) };
  const file = join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json');
  let asked = 0;
  const describe = async () => { asked++; return { result: 'refused' }; };
  const scan = async () => ({ ok: true, brand: 'uniview', brandName: 'u', channels: [{ channel: 1, codec: 'H264' }] });
  const r = new Recorders({ file, safeStorage: storage, scan, describe });
  const found = await r.check({ host: '192.0.2.9', user: 'view', password: 'Pa55word', brand: 'uniview' });
  await r.add(found.checkId, [{ channel: 1 }]);
  assert.equal(r.view().recorders[0].canReplay, true);
  const id = r.view().cameras[0].id;
  assert.equal((await r.replay(id, 60)).message, WHY.password);
  assert.equal((await r.replay(id, 60)).message, WHY.password);
  assert.equal(asked, 1);
  assert.ok(!JSON.stringify(r.view()).includes('Pa55word'));
  assert.ok(!readFileSync(file, 'utf8').includes('Pa55word@'));
  assert.equal((await r.replay('gone', 60)).message, WHY.brand);
});
