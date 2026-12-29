// The live screen: any number of cameras, no empty boxes, pages, and one camera big on a click.
import { computeLayout, makePages } from './grid-math.js';
import { el } from './dom.js';
import { makeTile } from './tile.js';
import { Rotation, SPEEDS, step, wrap, viewCameras } from './wall-logic.js';

export function showWall(root, { cameras: all, views = [], viewId = null, perPage: allPerPage = 0, seconds: allSeconds = 15, url, kiosk = false, onSetup, onPrefs = () => {}, refused = new Set(), onRefused, sample = false }) {
  const saved = { perPage: allPerPage, seconds: allSeconds }; // "All cameras"
  let view = views.find(v => v.id === viewId) ?? null;
  let cameras = viewCameras(all, view);
  let { perPage, seconds } = view ?? saved;
  const stage = el('div', { class: 'stage' });
  const bar = el('div', { class: 'bar' });
  const big = el('div', { class: 'big', hidden: true });
  root.replaceChildren(stage, bar, big, sample ? el('div', { class: 'sample-mark' }, 'Sample') : null);
  let pages = [], current = null, next = null, opened = null;

  function layer(index) {
    const list = pages[index] ?? [];
    const node = el('div', { class: 'layer' });
    const tiles = list.map((c, i) => makeTile(c, { url: q => url(c, q), delay: i * 60, refused, onRefused }));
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
    cameras = viewCameras(all, view);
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

  function drawBar() {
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
      !kiosk && onSetup && button('Setup', onSetup),
    ].filter(Boolean));
  }

  // One camera, whole screen: the small picture at once, full quality fades in. The grid stays connected behind it.
  function open(i) {
    close();
    const camera = cameras[wrap(i, cameras.length)];
    const small = makeTile(camera, { url: q => url(camera, q), refused, onRefused });
    const full = makeTile(camera, { url: q => url(camera, q), refused, onRefused, quality: 'f', onPlaying: () => full.node.classList.add('ready') });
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
    const node = e.target.closest('.tile');
    const tile = node && current.tiles.find(t => t.node === node);
    if (tile) open(cameras.indexOf(tile.camera));
  });
  big.addEventListener('click', close);
  const keys = e => {
    if (!opened) return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') open(opened.index + 1);
    if (e.key === 'ArrowLeft') open(opened.index - 1);
  };
  const resized = () => { if (current) place(current); if (next) place(next); };
  window.addEventListener('keydown', keys);
  window.addEventListener('resize', resized);
  reset();

  return function leave() {
    rotation.stop(); close(); current?.stop(); next?.stop();
    window.removeEventListener('keydown', keys);
    window.removeEventListener('resize', resized);
    root.replaceChildren();
  };
}
