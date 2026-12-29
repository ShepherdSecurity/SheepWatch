import { watchIdle } from './idle.js';
import { showSetup } from './setup.js';
import { showWall } from './wall.js';
import { sampleCameras } from './wall-logic.js';
import { el, field } from './dom.js';

const $ = id => document.getElementById(id);
const host = window.sheepwatch; // Windows app; missing in a plain browser
let leave = null;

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
  leave?.();
  leave = null;
  if (state.cameras.length && state.engine.installed) {
    only('wall');
    const refused = new Set(state.recorders.filter(r => r.needsPassword).map(r => r.id));
    leave = showWall($('wall'), { cameras: state.cameras, views: state.views, viewId: state.viewId, perPage: state.perPage, seconds: state.seconds, url: streamUrl, kiosk, onSetup: setup, onPrefs: p => host.prefs(p), refused, onRefused: camera => host.refused(camera.id) });
    return;
  }
  only('empty');
  $('connect').hidden = !host || kiosk; // setup is hidden in kiosk mode
  const note = !state.engine.installed ? 'The video engine is missing. Install SheepWatch again.'
    : kiosk ? 'Open SheepWatch (not the Kiosk shortcut) to set up cameras.' : '';
  $('note').textContent = note;
  $('note').hidden = !note;
}

function setup() {
  leave?.();
  leave = null;
  only('setup');
  showSetup($('setup'), host, { done: start });
}

function trySample() {
  only('wall');
  leave = showWall($('wall'), { cameras: sampleCameras(), sample: true, onSetup: start });
}

// Closing the kiosk asks for the PIN.
window.sheepwatchEvents?.onAskPin(() => {
  if (document.querySelector('dialog')) return;
  const pin = field('PIN to close SheepWatch', { type: 'password', inputMode: 'numeric', autocomplete: 'off' });
  const note = el('p', { class: 'note' });
  const box = el('dialog', { onclose: () => box.remove() }, el('form', {
    onsubmit: e => { e.preventDefault(); host.quit(pin.input.value).catch(err => { note.textContent = err.message; }); },
  }, pin.row, note, el('button', { type: 'submit' }, 'Close SheepWatch'), el('button', { type: 'button', class: 'quiet', onclick: () => box.close() }, 'Cancel')));
  document.body.append(box);
  box.showModal();
});

$('connect').addEventListener('click', setup);
$('sample').addEventListener('click', trySample);
start();
