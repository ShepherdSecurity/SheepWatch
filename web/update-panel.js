// The version card in Setup: what's running, Check now, and Update now or Later.
import { el } from './dom.js';
import { headline, updateNow } from './update-text.js';

export function updatePanel(host, first, { say, later, viewId }) {
  const card = el('div', { class: 'card update' });
  const run = fn => async () => { try { await fn(); await refresh(); } catch (e) { say(e.message); } };

  function show(u) {
    const busy = u.step !== 'idle' && u.step !== 'ready';
    card.replaceChildren(...[
      el('h2', {}, `SheepWatch ${u.current}`),
      el('p', { role: 'status' }, headline(u)),
      u.newer && u.problem && el('p', { class: 'note' }, u.problem),
      u.newer && u.notes.length && el('ul', {}, ...u.notes.map(n => el('li', {}, n))),
      u.newer && el('button', { type: 'button', disabled: busy, onclick: run(() => updateNow(host, text => confirm(text), viewId())) }, 'Update now'),
      u.newer && el('button', { type: 'button', class: 'quiet', onclick: later }, 'Later'),
      u.supported && !u.newer && el('button', { type: 'button', class: 'quiet', disabled: busy, onclick: run(() => host.updateCheck()) }, 'Check now'),
    ].filter(Boolean));
  }

  async function refresh() { show(await host.updateState()); }

  // Stops listening once Setup is redrawn or closed.
  let seen = false;
  const stop = () => { document.removeEventListener('sw-update', tick); clearInterval(timer); };
  const tick = () => {
    if (card.isConnected) seen = true;
    else if (seen) return stop();
    refresh().catch(stop); // locked or closed: nothing to show
  };
  document.addEventListener('sw-update', tick);
  const timer = setInterval(tick, 60000);
  show(first);
  return card;
}
