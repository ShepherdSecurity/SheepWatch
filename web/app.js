import { watchIdle } from './idle.js';
import { showSetup } from './setup.js';

const $ = id => document.getElementById(id);
const host = window.sheepwatch; // Windows app; missing in a plain browser

async function start() {
  const state = host ? await host.state() : { kiosk: false, engine: { installed: true }, cameras: [] };
  $('setup').hidden = true;
  $('empty').hidden = false;
  const count = state.cameras.length;
  $('title').textContent = count ? `${count} camera${count === 1 ? '' : 's'} connected` : 'No cameras yet';
  $('connect').textContent = count ? 'Setup' : 'Connect a recorder';
  $('connect').hidden = !host || state.kiosk; // setup is hidden in kiosk mode
  const note = !state.engine.installed ? 'The video engine is missing. Install SheepWatch again.'
    : state.kiosk ? 'Open SheepWatch (not the Kiosk shortcut) to set up cameras.' : '';
  $('note').textContent = note;
  $('note').hidden = !note;
  if (state.kiosk) watchIdle(window, idle => document.body.classList.toggle('idle', idle));
}

$('connect').addEventListener('click', () => {
  $('empty').hidden = true;
  $('setup').hidden = false;
  showSetup($('setup'), host, { done: start });
});
start();
