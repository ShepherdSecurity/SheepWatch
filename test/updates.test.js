import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createUpdates, isNewer, plainNotes } from '../desktop/updates.js';
import { saveResume, takeResume, RESUME_FOR } from '../desktop/resume.js';
import { saveConfig, loadConfig } from '../desktop/config-store.js';
import { headline, updateNow } from '../web/update-text.js';
import { nextVersion, changes } from '../scripts/release.mjs';

/** Stands in for electron-updater: no network. */
function fake({ version = '0.2.1', offline = false, damaged = false, refuses = false } = {}) {
  const u = new EventEmitter();
  u.calls = [];
  u.checkForUpdates = async () => { u.calls.push('check'); if (offline) throw new Error('net::ERR_INTERNET_DISCONNECTED'); return { updateInfo: { version, releaseNotes: '- Smoother video' } }; };
  u.downloadUpdate = async () => { u.calls.push('download'); if (damaged) throw new Error('sha512 checksum mismatch'); u.emit('download-progress', { percent: 50 }); };
  u.quitAndInstall = (...args) => { u.calls.push(`install ${args}`); if (refuses) u.emit('error', new Error('cannot run installer')); };
  return u;
}
const make = (opts, current = '0.2.0') => { const updater = fake(opts); return { updater, updates: createUpdates({ updater, current, now: () => 1000 }) }; };

test('a newer version is offered; the same or an older one is not', async () => {
  for (const [version, newer] of [['0.2.1', '0.2.1'], ['0.10.0', '0.10.0'], ['0.2.0', null], ['0.1.9', null]]) {
    const { updater, updates } = make({ version });
    const v = await updates.check();
    assert.equal(v.newer, newer, version);
    assert.equal(v.checkedAt, 1000);
    assert.deepEqual(updater.calls, ['check'], 'checking never downloads');
    assert.equal(updater.autoDownload, false);
    assert.equal(updater.autoInstallOnAppQuit, false);
  }
  assert.ok(isNewer('1.0.0', '0.9.9'));
});

test("with no internet it says it couldn't check and nothing else happens", async () => {
  const { updater, updates } = make({ offline: true });
  const v = await updates.check();
  assert.equal(headline(v), "Couldn't check");
  assert.equal(v.newer, null);
  assert.equal(await updates.download().then(x => x.step), 'idle');
  assert.equal(updates.install(), false);
  assert.deepEqual(updater.calls, ['check']);
});

test('a damaged download is refused and the current version stays', async () => {
  const { updater, updates } = make({ damaged: true });
  await updates.check();
  const v = await updates.download();
  assert.equal(v.step, 'idle');
  assert.match(v.problem, /unchanged/);
  assert.equal(updates.install(), false);
  assert.ok(!updater.calls.some(c => c.startsWith('install')));
});

test('Update now downloads first and restarts only after a yes', async () => {
  for (const yes of [false, true]) {
    const { updater, updates } = make();
    await updates.check();
    const host = { updateState: async () => updates.view(), updateDownload: () => updates.download(), updateInstall: async () => updates.install() };
    const asked = [];
    assert.equal(await updateNow(host, q => { asked.push(q); return yes; }, null), yes);
    assert.equal(asked.length, 1);
    assert.deepEqual(updater.calls, yes ? ['check', 'download', 'install true,true'] : ['check', 'download']);
  }
});

test("an installer that won't start puts the cameras back", async () => {
  const { updates } = make({ refuses: true });
  await updates.check();
  await updates.download();
  const done = [];
  assert.equal(updates.install({ before: () => done.push('stopped'), failed: () => done.push('restarted') }), false);
  assert.deepEqual(done, ['stopped', 'restarted']);
  assert.equal(updates.view().step, 'ready');
});

test('run from source there is nothing to check', async () => {
  const updates = createUpdates({ updater: null, current: '0.2.0' });
  assert.match(headline(await updates.check()), /installed app/);
});

test('the card says when it last checked', () => {
  const base = { supported: true, step: 'idle', newer: null, checkedAt: 0, problem: null };
  assert.equal(headline(base, 10 * 60000), 'Up to date, checked 10 minutes ago');
  assert.equal(headline({ ...base, newer: '0.2.3' }), 'Version 0.2.3 is ready');
});

test('release notes are plain lines', () => {
  assert.deepEqual(plainNotes('<ul><li>One &amp; two</li><li>Three</li></ul>'), ['One & two', 'Three']);
  assert.deepEqual(plainNotes([{ version: '1', note: '- A\n- B' }]), ['A', 'B']);
  assert.deepEqual(plainNotes(null), []);
});

test('it comes back in the same mode and view, once', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sw-')), 'resume.json');
  saveResume(file, { kiosk: true, viewId: 'v1' }, 5);
  assert.deepEqual(takeResume(file, 10), { kiosk: true, viewId: 'v1' });
  assert.ok(!existsSync(file));
  assert.equal(takeResume(file, 10), null);
  saveResume(file, { kiosk: true }, 0);
  assert.equal(takeResume(file, RESUME_FOR + 1), null);
});

test('settings survive an update: the installer leaves them alone', () => {
  const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const { build, dependencies } = JSON.parse(read('package.json'));
  assert.equal(build.appId, 'mn.shepherdsecurity.sheepwatch', 'a new id would be a second app');
  assert.ok(!build.nsis.deleteAppDataOnUninstall);
  assert.doesNotMatch(read('build/installer.nsh'), /APPDATA/i);
  assert.ok(dependencies['electron-updater'], 'must be packaged with the app');
  assert.equal(build.publish.repo, 'SheepWatch');
  const file = join(mkdtempSync(join(tmpdir(), 'sw-')), 'config.json');
  saveConfig(file, { cameras: [{ id: 'a' }], views: [{ id: 'v' }], pin: 'hash' });
  const { config } = loadConfig(file);
  assert.deepEqual([config.cameras.length, config.views.length, config.pin], [1, 1, 'hash']);
});

test('every release gets the next number and a short list of changes', () => {
  assert.equal(nextVersion('0.2.0', []), '0.2.0');
  assert.equal(nextVersion('0.2.0', ['v0.2.0', 'before-2026-12-29']), '0.2.1');
  assert.equal(nextVersion('0.2.0', ['v0.2.9', 'v0.2.10']), '0.2.11');
  assert.equal(nextVersion('0.3.0', ['v0.2.4']), '0.3.0');
  assert.equal(changes(['Workshop: SheepWatch: a fix', 'SheepWatch: a fix', 'claim #1 by x', 'Merge branch y']), '- A fix');
  assert.equal(changes([]), '- Small fixes');
});
