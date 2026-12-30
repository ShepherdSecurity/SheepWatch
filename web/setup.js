// The setup screen: connect a recorder, add by address, change or remove.
import { el, field } from './dom.js';
import { more } from './setup-more.js';
import { showReplayCheck } from './replay-check.js';
import { updatePanel } from './update-panel.js';

export function showSetup(root, host, { done, viewId = () => null }) {
  const note = el('p', { class: 'note', role: 'status' });
  const say = text => { note.textContent = text; };
  /** Runs one action with the button locked, and shows the reason if it fails. */
  const act = async (button, fn) => {
    button.disabled = true;
    try { await fn(); } catch (e) { say(e.message); }
    button.disabled = false;
  };

  function askPin() {
    const pin = field('Setup PIN', { type: 'password', inputMode: 'numeric', autocomplete: 'off' });
    const go = el('button', { type: 'submit' }, 'Unlock');
    root.replaceChildren(el('div', { class: 'setup' },
      el('div', { class: 'bar-top' }, el('h1', {}, 'Setup'), el('button', { type: 'button', onclick: done }, 'Back')),
      el('form', { onsubmit: e => { e.preventDefault(); act(go, async () => { await host.unlock(pin.input.value); say(''); await draw(); }); } }, pin.row, go), note));
  }

  async function draw() {
    const state = await host.state();
    if (state.locked) return askPin();
    const results = el('div', { class: 'channels' });
    const address = field('IP address', { autocomplete: 'off' });
    const user = field('Username', { autocomplete: 'off' });
    const password = field('Password', { type: 'password', autocomplete: 'new-password' });
    const port = field('Port', { type: 'number', value: '554' });
    const title = field('Name for this recorder (optional)');
    const brand = el('select', {}, el('option', { value: 'auto' }, 'Find it for me'), ...state.brands.map(b => el('option', { value: b.id }, b.name)));
    const check = el('button', { type: 'submit' }, 'Check connection');
    const connect = el('form', {
      onsubmit: e => {
        e.preventDefault();
        results.replaceChildren();
        say('Looking… this can take a minute on a large recorder.');
        act(check, async () => {
          const found = await host.check({ host: address.input.value, user: user.input.value, password: password.input.value, port: port.input.value, brand: brand.value, name: title.input.value });
          if (!found.ok) return say(found.message);
          say(`${found.brandName}: ${found.channels.length} cameras found. ${found.warning ?? ''}`);
          const rows = found.channels.map(ch => {
            const tick = el('input', { type: 'checkbox', checked: true });
            const name = el('input', { value: `Camera ${ch.channel}`, 'aria-label': `Name for channel ${ch.channel}` });
            return { channel: ch.channel, tick, name, row: el('div', { class: 'row' }, tick, el('span', {}, `Channel ${ch.channel}${ch.codec === 'H265' ? ' (H.265)' : ''}`), name) };
          });
          const add = el('button', { type: 'button', onclick: () => act(add, async () => {
            const n = await host.add(found.checkId, rows.filter(r => r.tick.checked).map(r => ({ channel: r.channel, name: r.name.value })));
            say(`Added ${n} cameras.`);
            password.input.value = '';
            await draw();
          }) }, 'Add cameras');
          results.replaceChildren(...rows.map(r => r.row), add);
        });
      },
    }, el('h2', {}, 'Connect a recorder'), address.row, user.row, password.row,
    el('label', { class: 'field' }, el('span', {}, 'Brand'), brand), port.row, title.row, check);

    const aName = field('Camera name');
    const full = field('Full quality address', { placeholder: 'rtsp://…' });
    const small = field('Small picture address', { placeholder: 'rtsp://…' });
    const aUser = field('Username', { autocomplete: 'off' });
    const aPass = field('Password', { type: 'password', autocomplete: 'new-password' });
    const addOne = el('button', { type: 'submit' }, 'Add camera');
    const byAddress = el('form', {
      onsubmit: e => {
        e.preventDefault();
        act(addOne, async () => {
          await host.addByAddress({ name: aName.input.value, full: full.input.value, small: small.input.value, user: aUser.input.value, password: aPass.input.value });
          say('Camera added.');
          await draw();
        });
      },
    }, el('h2', {}, 'Add by address'), el('p', {}, 'For anything else: UniFi Protect, Hanwha, Digital Watchdog, single cameras.'), aName.row, full.row, small.row, aUser.row, aPass.row, addOne);

    const update = host.updateState ? await host.updateState() : null;
    const version = update && updatePanel(host, update, { say, later: done, viewId });
    const list = state.recorders.map(r => recorderCard(r, state.cameras.filter(c => c.recorderId === r.id)));
    root.replaceChildren(el('div', { class: 'setup' },
      el('div', { class: 'bar-top' }, el('h1', {}, 'Setup'), el('button', { type: 'button', onclick: done }, 'Done')),
      // A waiting update goes on top; otherwise the version sits at the bottom.
      ...[note, update?.newer && version, ...list, connect, results, byAddress, ...more(state, host, { act, say, draw }), !update?.newer && version].filter(Boolean)));
  }

  function recorderCard(r, cameras) {
    const name = field('Name', { value: r.name });
    const isRecorder = r.kind === 'recorder';
    const address = field('IP address', { value: r.host ?? '' });
    const port = field('Port', { type: 'number', value: String(r.port ?? '') });
    const user = field('Username', { value: r.user });
    const password = field('New password', { type: 'password', autocomplete: 'new-password', placeholder: 'unchanged' });
    const save = el('button', { type: 'button', onclick: () => act(save, async () => {
      await host.edit(r.id, { name: name.input.value, user: user.input.value, password: password.input.value, ...(isRecorder ? { host: address.input.value, port: port.input.value } : {}) });
      say('Saved.');
      await draw();
    }) }, 'Save');
    const remove = el('button', { type: 'button', class: 'quiet', onclick: () => act(remove, async () => {
      if (!confirm(`Remove ${r.name} and its ${cameras.length} cameras?`)) return;
      await host.removeRecorder(r.id);
      await draw();
    }) }, isRecorder ? 'Remove recorder' : 'Remove');
    return el('details', { class: 'card', open: !!r.needsPassword }, el('summary', {}, `${r.name} (${cameras.length})${r.needsPassword ? ' – type the password again' : ''}`),
      name.row, isRecorder && address.row, isRecorder && port.row, user.row, password.row, save, remove,
      r.canReplay && replayRow(cameras),
      ...cameras.map(c => {
        const off = el('button', { type: 'button', class: 'quiet', onclick: () => act(off, async () => {
          if (!confirm(`Remove ${c.name}?`)) return;
          await host.removeCamera(c.id);
          await draw();
        }) }, 'Remove camera');
        return el('div', { class: 'row' }, el('span', {}, c.name), off);
      }));
  }

  /** A short test of the recorder's recording, before there's a replay screen. */
  function replayRow(cameras) {
    const camera = el('select', { 'aria-label': 'Camera to check replay on' }, ...cameras.map(c => el('option', { value: c.id }, c.name)));
    const back = el('select', { 'aria-label': 'How far back' }, ...[[30, '30 seconds back'], [60, '1 minute back'], [300, '5 minutes back']].map(([v, t]) => el('option', { value: String(v), selected: v === 60 }, t)));
    const go = el('button', { type: 'button', onclick: () => act(go, async () => {
      say('Asking the recorder…');
      await showReplayCheck(host, cameras.find(c => c.id === camera.value), Number(back.value));
      say('');
    }) }, 'Check replay');
    return el('div', { class: 'row' }, camera, back, go);
  }

  draw().catch(e => root.replaceChildren(el('p', {}, e.message)));
}
