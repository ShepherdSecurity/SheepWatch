import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildEngine, isCameraAddress } from '../desktop/engine-config.js';
import { createServer } from 'node:net';
import { Engine, backoff, redact, listening, freePort } from '../desktop/engine.js';

test('engine config has only the four modules and no passwords in it', () => {
  const { config, env, password } = buildEngine({ port: 4321, streams: [{ name: 'c1', url: 'rtsp://user:S3cretPass@192.0.2.1:554/a' }] });
  const c = JSON.parse(config);
  assert.deepEqual(c.app.modules, ['api', 'ws', 'rtsp', 'mp4']);
  assert.equal(c.api.listen, '127.0.0.1:4321');
  assert.equal(c.api.local_auth, true);
  assert.deepEqual(c.api.allow_paths, ['/api/ws']);
  assert.equal(c.rtsp.listen, '');
  assert.ok(!config.includes('S3cretPass'));
  assert.ok(!config.includes(password));
  assert.equal(env.SW_CAM_0, 'rtsp://user:S3cretPass@192.0.2.1:554/a');
  assert.equal(c.streams.c1, '${SW_CAM_0}');
});

test('a new login every run, and addresses that could run programs are refused', () => {
  assert.notEqual(buildEngine({ port: 1 }).password, buildEngine({ port: 1 }).password);
  for (const bad of ['exec:calc.exe', 'ffmpeg:x', 'echo:x', 'expr:1', 'http://x', 'rtsp://a b', '', null]) assert.ok(!isCameraAddress(bad), String(bad));
  assert.throws(() => buildEngine({ port: 1, streams: [{ name: 'c', url: 'exec:calc' }] }));
});

test('logs never show a password', () => {
  assert.equal(redact('dial rtsp://admin:p%40ss@192.0.2.1:554/x failed'), 'dial rtsp://***@192.0.2.1:554/x failed');
});

test('the engine is restarted with a growing wait, and not after stop', async () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(backoff), [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  const dir = mkdtempSync(join(tmpdir(), 'sw-'));
  const children = [], waits = [];
  let fire = null;
  const spawn = () => { const c = new EventEmitter(); c.killed = false; c.kill = () => { c.killed = true; }; children.push(c); return c; };
  const timers = { setTimeout: (fn, ms) => { waits.push(ms); fire = fn; return 1; }, clearTimeout: () => {} };
  const engine = new Engine({ exe: 'go2rtc.exe', dir, spawn, port: async () => 5000, timers, ready: async () => {} });
  await engine.start([]);
  assert.ok(!readFileSync(join(dir, 'engine.json'), 'utf8').includes(engine.info.password));
  children[0].emit('exit', 1);
  await fire();
  children[1].emit('error', new Error('gone'));
  children[1].emit('exit', 1); // the same death twice counts once
  await fire();
  assert.deepEqual(waits, [1000, 2000]);
  assert.equal(children.length, 3);
  engine.stop();
  assert.ok(children[2].killed);
  children[2].emit('exit', 0);
  assert.equal(waits.length, 2);
  assert.ok(!existsSync(engine.pidFile));
});

test('the app waits until the engine takes connections', async () => {
  const port = await freePort();
  assert.equal(await listening(port, { tries: 2, wait: 5 }), false);
  const server = createServer();
  setTimeout(() => server.listen(port, '127.0.0.1'), 40);
  assert.equal(await listening(port), true);
  server.close();
});
