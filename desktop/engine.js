// Keeps the video engine running: restarts it if it dies (1 s, doubling to 30 s), stops it on exit, and
// clears away one left over from a crash of the app.
import { spawn as nodeSpawn, execFileSync } from 'node:child_process';
import { createServer, connect } from 'node:net';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { buildEngine } from './engine-config.js';

export const backoff = tries => Math.min(1000 * 2 ** tries, 30000);
/** Camera addresses carry passwords; they must never reach a log. */
export const redact = text => String(text).replace(/\b((?:rtsp|rtsps|rtspx):\/\/)[^\s/]*@/gi, '$1***@');

/** Whole lines only, so a password can't be cut in two and slip past the clean-up. */
export function byLine(out, take) {
  let rest = '';
  out.on('data', d => {
    const lines = (rest + d).split('\n');
    rest = lines.pop().slice(-8000);
    for (const line of lines) if (line.trim()) take(line.trimEnd());
  });
  out.on('end', () => { if (rest.trim()) take(rest.trimEnd()); rest = ''; });
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

/** Waits until the engine takes connections, so the page never knocks before the door is open. */
export async function listening(port, { tries = 100, wait = 50 } = {}) {
  for (let i = 0; i < tries; i++) {
    const up = await new Promise(resolve => {
      const s = connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
      s.on('error', () => resolve(false));
    });
    if (up) return true;
    await new Promise(r => setTimeout(r, wait));
  }
  return false;
}

/** Is this process id still our engine? (The id may belong to something else by now.) */
export function isEngineProcess(pid, name, run = execFileSync) {
  try {
    const out = process.platform === 'win32'
      ? run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'])
      : run('ps', ['-p', String(pid), '-o', 'command=']);
    return String(out).toLowerCase().includes(name.toLowerCase());
  } catch { return false; }
}

export class Engine {
  constructor({ exe, dir, spawn = nodeSpawn, port = freePort, timers = globalThis, log = () => {}, stillOurs = isEngineProcess, ready = listening }) {
    Object.assign(this, { exe, dir, spawn, port, timers, log, stillOurs, ready });
    this.streams = [];
    this.child = null;
    this.info = null; // {url, username, password}
    this.tries = 0;
    this.stopped = true;
    this.run = 0;
  }

  get pidFile() { return join(this.dir, 'engine.pid'); }
  get available() { return existsSync(this.exe); }

  killLeftover() {
    try {
      const pid = Number(readFileSync(this.pidFile, 'utf8'));
      if (pid > 0 && this.stillOurs(pid, basename(this.exe))) process.kill(pid);
    } catch { /* nothing left over */ }
    rmSync(this.pidFile, { force: true });
  }

  async start(streams = this.streams) {
    this.stop();
    this.streams = streams;
    this.stopped = false;
    mkdirSync(this.dir, { recursive: true });
    await this.launch(++this.run);
    return this.info;
  }

  async launch(run) {
    const port = await this.port();
    if (run !== this.run || this.stopped) return; // stopped or restarted while we waited
    const { config, env, username, password } = buildEngine({ port, streams: this.streams });
    const file = join(this.dir, 'engine.json');
    writeFileSync(file, config);
    const child = this.spawn(this.exe, ['-config', file], { cwd: this.dir, env: { ...process.env, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    this.info = { url: `ws://127.0.0.1:${port}/api/ws`, port, username, password };
    if (child.pid) writeFileSync(this.pidFile, String(child.pid));
    for (const out of [child.stdout, child.stderr]) if (out) byLine(out, line => this.log(redact(line)));
    const started = Date.now();
    let gone = false;
    const died = why => {
      if (gone || run !== this.run || this.stopped) return;
      gone = true;
      this.child = null;
      if (Date.now() - started > 60000) this.tries = 0;
      const wait = backoff(this.tries++);
      this.log(`engine stopped (${why}); starting again in ${wait / 1000} s`);
      this.timer = this.timers.setTimeout(() => this.launch(run).catch(e => this.log(redact(e.message))), wait);
    };
    child.on('exit', code => died(`exit ${code}`));
    child.on('error', e => died(e.message));
    await this.ready(port);
  }

  stop() {
    this.stopped = true;
    this.run++;
    this.timers.clearTimeout(this.timer);
    if (this.child) this.child.kill();
    this.child = null;
    rmSync(this.pidFile, { force: true });
  }
}
