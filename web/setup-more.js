// Setup: camera names, order and size, views, the PIN, start with Windows, backup.
import { el, field } from './dom.js';
import { SPEEDS, H265_NO_PROCESSOR, h265Cameras, troubleAdvice } from './wall-logic.js';
import { describeReading, health, report, worstFirst } from './health.js';

export function more(state, host, { act, say, draw }) {
  const button = (label, fn, props = {}) => {
    const b = el('button', { type: 'button', ...props, onclick: () => act(b, fn) }, label);
    return b;
  };
  const change = async fn => { await fn(); await draw(); };

  const rows = state.cameras.map((c, i) => {
    const row = el('div', {
      class: 'row', draggable: true,
      ondragstart: e => e.dataTransfer.setData('text/plain', c.id),
      ondragover: e => e.preventDefault(),
      ondrop: e => { e.preventDefault(); change(() => host.moveCamera(e.dataTransfer.getData('text/plain'), i)).catch(err => say(err.message)); },
    },
    el('input', { value: c.name, 'aria-label': `Name of camera ${i + 1}`, onchange: e => host.renameCamera(c.id, e.target.value).then(() => say('Saved.'), err => say(err.message)) }),
    el('label', {}, el('input', { type: 'checkbox', checked: c.big, onchange: e => host.setLarger(c.id, e.target.checked).catch(err => say(err.message)) }), ' Larger'),
    el('span', {},
      button('▲', () => change(() => host.moveCamera(c.id, i - 1)), { class: 'quiet', disabled: i === 0, 'aria-label': `Move ${c.name} up` }),
      button('▼', () => change(() => host.moveCamera(c.id, i + 1)), { class: 'quiet', disabled: i === state.cameras.length - 1, 'aria-label': `Move ${c.name} down` })));
    return row;
  });
  const order = el('details', { class: 'card' }, el('summary', {}, 'Camera names, order and size'), el('p', {}, 'Drag a row, or use the arrows. Larger cameras get the big spots first.'), ...rows);

  const copy = button('Copy report', async () => {
    const text = report(state);
    try {
      await navigator.clipboard.writeText(text);
      say('Report copied. It has no names, addresses or passwords.');
    } catch {
      copy.after(el('textarea', { value: text, readOnly: true, rows: 10, 'aria-label': 'Report' }));
      say('Select the report below and copy it.');
    }
  });
  const condition = el('details', { class: 'card' }, el('summary', {}, 'Camera health'),
    el('p', {}, 'Worst first, from the last 5 minutes each camera was on screen. Watch Show all for 5 minutes first. On the live screen, right-click a camera for the same.'),
    copy,
    ...worstFirst(state.cameras).map(({ camera, number, reading }) => el('div', { class: 'row' },
      el('span', {}, `${number}. ${camera.name}`),
      el('small', {}, describeReading(reading).map(([k, v]) => `${k}: ${v}`).join(' · ')))));

  const viewForm = view => {
    const name = field('View name', { value: view?.name ?? '' });
    const perPage = field('On screen (empty = all)', { type: 'number', min: 1, value: view?.perPage ? String(view.perPage) : '' });
    const seconds = el('select', {}, ...SPEEDS.map(s => el('option', { value: String(s), selected: s === (view?.seconds ?? 15) }, `${s} s`)));
    const ticks = state.cameras.map(c => ({ id: c.id, box: el('input', { type: 'checkbox', checked: !!view?.cameras.includes(c.id) }), name: c.name }));
    return el('details', { class: 'card' }, el('summary', {}, view ? view.name : 'New view'), name.row,
      ...ticks.map(t => el('label', { class: 'tick' }, t.box, ` ${t.name}`)),
      perPage.row, el('label', { class: 'field' }, el('span', {}, 'Seconds per page'), seconds),
      button('Save view', () => change(() => host.saveView({ id: view?.id, name: name.input.value, cameras: ticks.filter(t => t.box.checked).map(t => t.id), perPage: Number(perPage.input.value), seconds: Number(seconds.value) }))),
      view && button('Remove view', () => change(() => host.removeView(view.id)), { class: 'quiet' }));
  };
  const startOn = el('select', { onchange: e => host.startOn(e.target.value).then(() => say('Saved.'), err => say(err.message)) },
    el('option', { value: '' }, 'All cameras'), ...state.views.map(v => el('option', { value: v.id, selected: v.id === state.viewId }, v.name)));
  const views = el('section', {}, el('h2', {}, 'Views'), el('label', { class: 'field' }, el('span', {}, 'Starts on'), startOn), ...state.views.map(viewForm), viewForm(null));

  const pin = field(state.pinSet ? 'New PIN' : 'PIN (4 to 12 digits)', { type: 'password', inputMode: 'numeric', autocomplete: 'off' });
  const auto = el('input', { type: 'checkbox', checked: state.autostart, onchange: e => host.autostart(e.target.checked).then(() => say('Saved.'), err => say(err.message)) });
  const locking = el('div', { class: 'card' }, el('h2', {}, 'Lock and start'),
    el('p', {}, state.pinSet ? 'A PIN is set. Setup and closing the kiosk ask for it.' : 'With a PIN, volunteers can’t change setup.'),
    pin.row,
    button('Set PIN', () => change(async () => { if (!pin.input.value) return; await host.setPin(pin.input.value); say('PIN set.'); })),
    state.pinSet && button('Turn PIN off', () => change(() => host.setPin('')), { class: 'quiet' }),
    el('label', { class: 'tick' }, auto, ' Start with Windows in kiosk mode'));

  const h265 = h265Cameras(state.cameras, c => health.codec(c.id));
  const decoding = el('select', {
    'aria-label': 'Video decoding',
    onchange: e => {
      if (!confirm('SheepWatch restarts to change this. Restart now?')) { e.target.value = state.decoding; return; }
      host.setDecoding(e.target.value).then(() => say('Restarting…'), err => say(err.message));
    },
  }, ...[['auto', 'Automatic'], ['graphics', 'Graphics card'], ['processor', 'Processor only']].map(([v, t]) => el('option', { value: v, selected: v === state.decoding, disabled: v === 'processor' && h265.length > 0 }, t)));
  // A waiting message about the graphics card. It goes away here too once it's over.
  const advice = health.trouble.shown && troubleAdvice({ cameras: state.cameras, ids: health.trouble.cameraIds(), decoding: state.decoding, seen: c => health.codec(c.id) });
  const warning = advice && el('p', { class: 'warning', role: 'alert' }, `${advice.offer ? 'Several cameras had video errors.' : advice.text} ${advice.names.join(', ')}`);
  if (warning) {
    const timer = setInterval(() => { if (!health.trouble.shown || !warning.isConnected) { warning.remove(); clearInterval(timer); } }, 1000);
  }
  const video = el('div', { class: 'card' }, el('h2', {}, 'Video decoding'),
    warning,
    el('p', {}, h265.length ? `${H265_NO_PROCESSOR} ${h265.map(c => c.name).join(', ')}` : 'If pictures smear, freeze or flash with many cameras, try Processor only. It makes the processor work harder.'), decoding);

  const boxes = el('input', { type: 'checkbox', checked: state.motionBoxes, onchange: e => host.setMotionBoxes(e.target.checked).then(() => say('Saved.'), err => say(err.message)) });
  const motion = el('div', { class: 'card' }, el('h2', {}, 'Movement'),
    el('label', { class: 'tick' }, boxes, ' Red boxes around movement'),
    el('p', {}, 'Shows where the recorder says something is moving. For now: cameras sending H.265 from an Alibi Vigilant / Uniview recorder. Right-click a camera to see whether it sends them.'));

  const backup = el('div', { class: 'card' }, el('h2', {}, 'Back up or move to another PC'),
    el('p', {}, 'Passwords are never in the file. After importing, type each recorder’s password again.'),
    button('Export settings', async () => { if (await host.export()) say('Saved the settings file.'); }),
    button('Import settings', async () => {
      if (state.cameras.length && !confirm('Importing replaces the cameras and views on this PC. Continue?')) return;
      const n = await host.import();
      if (n === null) return;
      say(`Imported ${n} cameras. Type each recorder's password, then Save.`);
      await draw();
    }, { class: 'quiet' }));

  return [state.cameras.length ? order : null, state.cameras.length ? views : null, state.cameras.length ? condition : null, state.cameras.length ? motion : null, video, locking, backup].filter(Boolean);
}
