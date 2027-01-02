// The live screen: any number of cameras, no empty boxes, pages, and one camera big on a click.
import { computeLayout, makePages } from './grid-math.js';
import { el } from './dom.js';
import { applyArrangement, layoutOf, viewList } from './arrange.js';
import { arrangeMode } from './arrange-mode.js';
import { makeTile } from './tile.js';
import { describeReading, health } from './health.js';
import { motionText } from './motion.js';
import { pc } from './pc-lock.js';
import { Rotation, SPEEDS, step, wrap } from './wall-logic.js';

export function showWall(root, { cameras: all, views = [], viewId = null, perPage: allPerPage = 0, seconds: allSeconds = 15, url, kiosk = false, onSetup, onPrefs = () => {}, refused = new Set(), onRefused, arranger, sample = false, motionBoxes = true, saveMotion }) {
  const saved = { perPage: allPerPage, seconds: allSeconds }; // "All cameras"
  let view = views.find(v => v.id === viewId) ?? null;
  let cameras = viewList(all, view);
  let { perPage, seconds } = view ?? saved;
  const stage = el('div', { class: 'stage' });
  const bar = el('div', { class: 'bar' });
  const big = el('div', { class: 'big', hidden: true });
  root.replaceChildren(stage, bar, big, sample ? el('div', { class: 'sample-mark' }, 'Sample') : null);
  let pages = [], current = null, next = null, opened = null, arranging = null, gone = false;

  const tile = (c, i) => makeTile(c, { url: q => url(c, q), delay: i * 60, refused, onRefused, motionBoxes, covered: () => !!opened });

  function layer(index) {
    const list = pages[index] ?? [];
    const node = el('div', { class: 'layer' });
    const tiles = list.map((c, i) => tile(c, i));
    node.append(...tiles.map(t => t.node));
    stage.append(node);
    const out = { index, node, tiles, stop() { tiles.forEach(t => t.stop()); node.remove(); } };
    place(out);
    return out;
  }

  function place(l) {
    const w = stage.clientWidth || window.innerWidth, h = stage.clientHeight || window.innerHeight;
    const { tiles } = computeLayout(l.tiles.length, w / h, l.tiles.filter(t => t.camera.big).length);
    tiles.forEach((t, i) => {
      const node = l.tiles[i].node;
      l.tiles[i].rect = t;
      Object.assign(node.style, { left: `${t.x * 100}%`, top: `${t.y * 100}%`, width: `${t.w * 100}%`, height: `${t.h * 100}%` });
      // The name goes in the spare strip under the picture when there is one, else on it.
      node.classList.toggle('below', t.h * h - (t.w * w * 9) / 16 >= Math.max(20, h * 0.028));
    });
  }

  const rotation = new Rotation({
    preload: i => { if (next?.index !== i) { next?.stop(); next = layer(i); next.node.classList.add('waiting'); } },
    show: i => {
      const ready = next?.index === i ? next : null;
      if (!ready) next?.stop();
      next = null;
      const fresh = ready ?? layer(i);
      fresh.node.classList.remove('waiting');
      current?.stop();
      current = fresh;
      drawBar();
    },
  });

  function reset() {
    current?.stop(); next?.stop(); current = next = null;
    pages = makePages(cameras, perPage);
    current = layer(0);
    rotation.set({ pages: pages.length, seconds, index: 0 });
    drawBar();
  }

  /** Keeps what was changed with the view it belongs to. */
  function keep() {
    Object.assign(view ?? saved, { perPage, seconds });
    onPrefs({ viewId: view?.id ?? null, perPage, seconds });
  }

  function choose(next) {
    view = next;
    cameras = viewList(all, view);
    ({ perPage, seconds } = view ?? saved);
    keep();
    reset();
  }

  const button = (label, onclick, title) => el('button', { type: 'button', onclick: e => { e.stopPropagation(); onclick(); }, title: title ?? label, 'aria-label': title ?? label }, label);

  function change(by) {
    perPage = by === null ? 0 : step(perPage, cameras.length, by);
    keep();
    reset();
  }

  /** Shows a page of a new arrangement. Cameras already on screen are only moved, never reconnected. */
  function rearrange(list, index) {
    cameras = list;
    pages = makePages(cameras, perPage);
    const have = new Map(current.tiles.map(t => [t.camera.id, t]));
    current.index = index;
    current.tiles = pages[index].map((c, i) => {
      let t = have.get(c.id);
      have.delete(c.id);
      if (!t) { t = tile(c, i); current.node.append(t.node); }
      t.camera = c;
      return t;
    });
    have.forEach(t => t.stop());
    rotation.set({ pages: pages.length, index });
    place(current);
  }

  async function arrange() {
    if (!(await arranger.unlock()) || gone || arranging) return;
    close();
    next?.stop(); next = null;
    const wasPlaying = rotation.playing;
    rotation.set({ playing: false });
    const before = cameras;
    arranging = arrangeMode({ stage, bar, tiles: () => current.tiles, render: rearrange, redraw: drawBar, list: cameras, perPage: () => perPage, page: rotation.index, pages: () => pages.length });
    arranging.wasPlaying = wasPlaying;
    arranging.before = before;
    arranging.paint();
    drawBar();
  }

  function finish() {
    const { wasPlaying } = arranging;
    arranging.stop();
    arranging = null;
    rotation.set({ playing: wasPlaying });
    arranger.lock();
    drawBar();
  }

  async function done() {
    const layout = layoutOf(cameras);
    if (JSON.stringify(layout) !== JSON.stringify(layoutOf(arranging.before))) {
      try { await arranger.save(view?.id ?? null, layout); } catch (e) { arranging.error = e.message; drawBar(); return; }
      applyArrangement({ cameras: all, views }, view?.id ?? null, layout);
    }
    finish();
  }

  function cancel() {
    rearrange(arranging.before, Math.min(rotation.index, makePages(arranging.before, perPage).length - 1));
    finish();
  }

  function drawArrangeBar() {
    const arrow = (label, by, title) => {
      const b = button(label, () => arranging.turn(by), title);
      b.dataset.page = by;
      return b;
    };
    bar.replaceChildren(...[
      el('span', {}, arranging.error ?? 'Drag a camera onto another to trade places'),
      ...(pages.length > 1 ? [arrow('◀', -1, 'Page back'), el('span', {}, `Page ${rotation.index + 1} of ${pages.length}`), arrow('▶', 1, 'Page forward')] : []),
      button('Done', done), button('Cancel', cancel),
    ]);
  }

  function drawBar() {
    if (arranging) return drawArrangeBar();
    const speed = el('select', { 'aria-label': 'Seconds per page', onchange: e => { seconds = Number(e.target.value); rotation.set({ seconds }); keep(); } },
      ...SPEEDS.map(s => el('option', { value: String(s), selected: s === seconds }, `every ${s} s`)));
    const paging = pages.length > 1 && [
      button('◀', () => rotation.go(-1), 'Page back'),
      el('span', {}, `Page ${rotation.index + 1} of ${pages.length}`),
      button('▶', () => rotation.go(1), 'Page forward'),
      button(rotation.playing ? 'Pause' : 'Play', () => { next?.stop(); next = null; rotation.set({ playing: !rotation.playing }); drawBar(); }),
      speed,
    ];
    const choices = views.length && [null, ...views].map(v => {
      const b = button(v ? v.name : 'All cameras', () => choose(v));
      b.classList.toggle('current', v === view);
      return b;
    });
    bar.replaceChildren(...[
      ...(choices || []),
      el('span', {}, 'On screen'), button('−', () => change(-1), 'Show fewer'), el('strong', {}, String(perPage || cameras.length)),
      button('+', () => change(1), 'Show more'), button('Show all', () => change(null)),
      ...(paging || []),
      button('Full screen', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())),
      !kiosk && arranger && button('Arrange', arrange),
      !kiosk && onSetup && Object.assign(button('Setup', onSetup), { className: 'setup-button' }),
    ].filter(Boolean));
  }

  // One camera, whole screen: the small picture at once, full quality fades in. The grid stays connected behind it.
  function open(i) {
    close();
    const camera = cameras[wrap(i, cameras.length)];
    // The grid's player already writes this picture's health record; a second writer would mix up their totals.
    const small = makeTile(camera, { url: q => url(camera, q), refused, onRefused, measured: false, motionBoxes });
    const full = makeTile(camera, { url: q => url(camera, q), refused, onRefused, quality: 'f', motionBoxes, motionFallback: () => small.motion(), onPlaying: () => full.node.classList.add('ready') });
    full.node.classList.add('full');
    big.append(small.node, full.node);
    big.hidden = false;
    opened = { index: wrap(i, cameras.length), small, full };
  }
  function close() {
    opened?.small.stop(); opened?.full.stop(); opened = null;
    big.hidden = true;
  }

  stage.addEventListener('click', e => {
    if (arranging) return;
    const node = e.target.closest('.tile');
    const tile = node && current.tiles.find(t => t.node === node);
    if (tile) open(cameras.findIndex(c => c.id === tile.camera.id));
  });
  big.addEventListener('click', close);

  // Right-click (or press and hold) a picture: what it has been doing lately.
  let details = null;
  function showDetails(tile) {
    details?.close();
    const list = el('dl', { class: 'health' });
    const fill = () => list.replaceChildren(...describeReading(health.read(tile.key)).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
    fill();
    const timer = setInterval(fill, 1000);
    const said = el('p', { class: 'note', role: 'status' });
    const save = saveMotion && !tile.camera.sample && el('button', { type: 'button', onclick: async () => {
      const text = motionText(tile.camera.id);
      if (!text) { said.textContent = 'No motion data from this camera in the last 2 minutes.'; return; }
      try { await saveMotion(tile.camera.id, text); said.textContent = 'Saved'; } catch (e) { said.textContent = e.message; }
    } }, 'Save motion report');
    const box = el('dialog', { onclose: () => { clearInterval(timer); box.remove(); if (details === box) details = null; } },
      el('h2', {}, tile.camera.name), tile.camera.sample ? el('p', {}, 'A sample camera has no video.') : list,
      ...(save ? [said, save] : []), // "Saved" shows above the buttons, where a short screen still has it
      el('button', { type: 'button', onclick: () => box.close() }, 'Close'));
    details = box;
    document.body.append(box);
    box.showModal();
  }
  stage.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (arranging) return; // there a right-click makes the camera larger
    const node = e.target.closest('.tile');
    const tile = node && current.tiles.find(t => t.node === node);
    if (tile) showDetails(tile);
  });
  big.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (opened) showDetails(opened.full.node.classList.contains('ready') ? opened.full : opened.small);
  });

  const keys = e => {
    if (arranging) {
      if (!arranging.key(e) && e.key === 'Escape') cancel();
      return;
    }
    if (!opened || details) return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') open(opened.index + 1);
    if (e.key === 'ArrowLeft') open(opened.index - 1);
  };
  const resized = () => { if (current) place(current); if (next) place(next); };
  window.addEventListener('keydown', keys);
  window.addEventListener('resize', resized);
  // While Windows is locked no pages turn; each picture stops and restarts itself.
  const unwatch = pc.onChange(locked => {
    if (locked) { next?.stop(); next = null; }
    rotation.hold(locked);
  });
  rotation.hold(pc.locked);
  reset();

  return function leave() {
    gone = true; unwatch(); arranging?.stop(); arranging = null;
    rotation.stop(); details?.close(); close(); current?.stop(); next?.stop();
    window.removeEventListener('keydown', keys);
    window.removeEventListener('resize', resized);
    root.replaceChildren();
  };
}
