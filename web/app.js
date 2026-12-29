import { watchIdle } from './idle.js';
import { showSetup } from './setup.js';
import { showWall } from './wall.js';
import { sampleCameras } from './wall-logic.js';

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
  const state = host ? await host.state() : { kiosk: false, engine: { installed: true }, cameras: [] };
  kiosk = state.kiosk;
  leave?.();
  leave = null;
  if (state.cameras.length && state.engine.installed) {
    only('wall');
    leave = showWall($('wall'), { cameras: state.cameras, perPage: state.perPage, seconds: state.seconds, url: streamUrl, kiosk, onSetup: setup, onPrefs: p => host.prefs(p) });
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

$('connect').addEventListener('click', setup);
$('sample').addEventListener('click', trySample);
start();
