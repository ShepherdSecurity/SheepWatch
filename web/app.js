import { watchIdle } from './idle.js';

const $ = id => document.getElementById(id);
const host = window.sheepwatch; // Windows app; missing in a plain browser
const state = host ? await host.state() : { kiosk: false, engine: { installed: true } };

if (state.kiosk) {
  watchIdle(window, idle => document.body.classList.toggle('idle', idle));
  $('connect').hidden = true; // setup is hidden in kiosk mode
  $('note').textContent = 'Open SheepWatch (not the Kiosk shortcut) to set up cameras.';
  $('note').hidden = false;
}
if (!state.engine.installed) {
  $('note').textContent = 'The video engine is missing. Install SheepWatch again.';
  $('note').hidden = false;
}
$('connect').addEventListener('click', () => {
  $('note').textContent = 'Connecting a recorder arrives in the next update.';
  $('note').hidden = false;
});
