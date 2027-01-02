import { watchIdle } from './idle.js';
import { showSetup } from './setup.js';
import { showWall } from './wall.js';
import { sampleCameras, troubleAdvice } from './wall-logic.js';
import { el, field } from './dom.js';
import { decoders, health } from './health.js';
import { pc } from './pc-lock.js';

const $ = id => document.getElementById(id);
const host = window.sheepwatch; // Windows app; missing in a plain browser
let leave = null;
let viewId = null; // the view on screen, so an update can come back to it

/** The small dot on the Setup button. */
const dot = state => document.body.classList.toggle('has-update', !!state.updateDot);

// The bar (and in kiosk mode the pointer) hides after 4 s without the mouse.
let kiosk = false;
watchIdle(window, idle => {
  document.body.classList.toggle('still', idle);
  document.body.classList.toggle('idle', idle && kiosk);
});

function only(id) {
  for (const other of ['empty', 'setup', 'wall']) $(other).hidden = other !== id;
}

const streamUrl = async (camera, quality) => `${(await host.state()).engine.url}?src=${camera.id}${quality}`;

async function start() {
  await host?.lock(); // leaving setup locks it again
  const state = host ? await host.state() : { kiosk: false, engine: { installed: true }, cameras: [] };
  kiosk = state.kiosk;
  pc.set(state.pcLocked); // a window opened or reloaded while locked stays stopped
  viewId = state.viewId ?? null;
  dot(state);
  leave?.();
  leave = null;
  if (state.cameras.length && state.engine.installed) {
    only('wall');
    const refused = new Set(state.recorders.filter(r => r.needsPassword).map(r => r.id));
    leave = showWall($('wall'), { cameras: state.cameras, views: state.views, viewId: state.viewId, perPage: state.perPage, seconds: state.seconds, url: streamUrl, kiosk, onSetup: setup, onPrefs: p => { viewId = p.viewId; host.prefs(p); }, arranger: arranger(), motionBoxes: state.motionBoxes, saveMotion: host && ((id, text) => host.motionReport(id, text)), refused, onRefused: camera => host.refused(camera.id) });
    return;
  }
  only('empty');
  $('connect').hidden = !host || kiosk; // setup is hidden in kiosk mode
  const note = !state.engine.installed ? 'The video engine is missing. Install SheepWatch again.'
    : kiosk ? 'Open SheepWatch (not the Kiosk shortcut) to set up cameras.' : '';
  $('note').textContent = note;
  $('note').hidden = !note;
}

// Arranging asks for the PIN, and locks again when it's finished.
function arranger() {
  return {
    unlock: async () => !(await host.state()).pinSet || askPin('PIN to arrange cameras', 'Unlock', value => host.unlock(value)),
    save: (viewId, layout) => host.arrange(viewId, layout),
    lock: () => host.lock(),
  };
}

/** Resolves true when the PIN was accepted, false when the box was closed. */
function askPin(title, action, submit) {
  if (document.querySelector('dialog')) return Promise.resolve(false);
  return new Promise(done => {
    let ok = false;
    const pin = field(title, { type: 'password', inputMode: 'numeric', autocomplete: 'off' });
    const note = el('p', { class: 'note' });
    const box = el('dialog', { onclose: () => { box.remove(); done(ok); } }, el('form', {
      onsubmit: e => { e.preventDefault(); submit(pin.input.value).then(() => { ok = true; box.close(); }, err => { note.textContent = err.message; }); },
    }, pin.row, note, el('button', { type: 'submit' }, action), el('button', { type: 'button', class: 'quiet', onclick: () => box.close() }, 'Cancel')));
    document.body.append(box);
    box.showModal();
  });
}

function setup() {
  leave?.();
  leave = null;
  only('setup');
  showSetup($('setup'), host, { done: start, viewId: () => viewId });
}

function trySample() {
  only('wall');
  // Sample cameras can be arranged too; nothing is saved.
  const arranger = { unlock: async () => true, save: async () => {}, lock() {} };
  leave = showWall($('wall'), { cameras: sampleCameras(), sample: true, arranger, onSetup: start });
}

// Which part of the PC decodes each picture, for Camera health.
if (host) setInterval(async () => {
  if ($('wall').hidden) return;
  const list = await host.decoders().catch(() => []);
  decoders.clear();
  for (const [url, hardware] of list) decoders.set(url, hardware);
}, 2000);

// A camera changed in the recorder since it was added: keep what it plays now.
health.onCodec = (id, codec) => host?.setCodec(id, codec).catch(() => {});

// Each decode error goes in the app's log.
health.onDecodeError = seen => host?.decodeError(seen).catch(() => {});

// Graphics card trouble, on the live screen. Never in kiosk mode or while locked; then it waits in Setup.
let offer = null, dismissed = false;
async function trouble() {
  const shown = health.trouble.tick(Date.now(), !$('wall').hidden && health.live.size > 0);
  if (!shown) dismissed = false;
  const state = shown && !dismissed && host && !$('wall').hidden ? await host.state() : null;
  const advice = state && !state.kiosk && !state.locked && troubleAdvice({ cameras: state.cameras, ids: health.trouble.cameraIds(), decoding: state.decoding, seen: c => health.codec(c.id) });
  const key = advice ? JSON.stringify(advice) : '';
  if ((offer?.dataset.key ?? '') === key) return;
  offer?.remove();
  offer = null;
  if (!advice) return;
  offer = el('div', { class: 'offer', role: 'alert' },
    el('span', {}, `${advice.text} ${advice.names.join(', ')}`),
    advice.offer && el('button', { type: 'button', onclick: () => host.setDecoding('processor') }, 'Switch to Processor only'),
    el('button', { type: 'button', class: 'quiet', onclick: () => { dismissed = true; offer?.remove(); offer = null; } }, advice.offer ? 'Not now' : 'Close'));
  offer.dataset.key = key;
  document.body.append(offer);
}
setInterval(() => trouble().catch(() => {}), 1000);

// Closing the kiosk asks for the PIN.
window.sheepwatchEvents?.onAskPin(() => askPin('PIN to close SheepWatch', 'Close SheepWatch', value => host.quit(value)));

window.sheepwatchEvents?.onPcLock?.(locked => pc.set(locked));

window.sheepwatchEvents?.onUpdate?.(async () => {
  dot(await host.state());
  document.dispatchEvent(new Event('sw-update'));
});

$('connect').addEventListener('click', setup);
$('sample').addEventListener('click', trySample);
start();
