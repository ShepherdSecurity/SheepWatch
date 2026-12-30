// Arrange on the live screen: drag cameras with a mouse or finger, or move them with the keyboard.
import { el } from './dom.js';
import { movePage, neighbor, toggleLarge, trade } from './arrange.js';

/**
 * @param wall.stage      where the camera tiles are
 * @param wall.bar        the bottom bar
 * @param wall.tiles      () => tiles on the page now, each {node, camera, rect}
 * @param wall.render     (list, page) => shows that page of the list, keeping the players it already has
 * @param wall.redraw     () => draws the bar again
 */
export function arrangeMode({ stage, bar, tiles, render, redraw, list, perPage, page, pages }) {
  const m = { list, page, focus: 0, picked: null };
  let drag = null;
  const label = el('div', { class: 'dragging', hidden: true });
  stage.parentNode.append(label);

  function paint() {
    tiles().forEach((t, i) => {
      let tool = t.node.querySelector('.size');
      if (!tool) {
        tool = el('button', { type: 'button', class: 'size', onclick: e => { e.stopPropagation(); size(tool.dataset.id); } });
        tool.addEventListener('pointerdown', e => e.stopPropagation());
        t.node.append(tool);
      }
      tool.dataset.id = t.camera.id;
      tool.textContent = t.camera.big ? 'Normal size' : 'Larger';
      t.node.classList.toggle('focus', i === m.focus);
      t.node.classList.toggle('picked', t.camera.id === m.picked);
    });
  }

  function show(nextList, nextPage = m.page) {
    m.list = nextList;
    m.page = nextPage;
    render(m.list, m.page);
    m.focus = Math.min(m.focus, tiles().length - 1);
    paint();
    redraw();
  }

  const size = id => show(toggleLarge(m.list, id));
  const focusOn = id => { m.focus = Math.max(0, tiles().findIndex(t => t.camera.id === id)); paint(); };
  const toPage = (id, by) => { const r = movePage(m.list, perPage(), id, by); show(r.list, r.page); focusOn(id); };

  const tileAt = node => tiles().find(t => t.node === node?.closest?.('.tile'));
  const under = e => document.elementFromPoint(e.clientX, e.clientY);
  const clearOver = () => stage.parentNode.querySelectorAll('.over').forEach(n => n.classList.remove('over'));

  function down(e) {
    const tile = e.button === 0 && tileAt(e.target);
    if (!tile) return;
    e.preventDefault();
    drag = { id: tile.camera.id, pointer: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    label.textContent = tile.camera.name;
    focusOn(drag.id);
  }
  function move(e) {
    if (drag?.pointer !== e.pointerId) return;
    drag.moved ||= Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 8;
    if (!drag.moved) return;
    label.hidden = false;
    Object.assign(label.style, { left: `${e.clientX}px`, top: `${e.clientY}px` });
    clearOver();
    (under(e)?.closest('[data-page]') ?? tileAt(under(e))?.node)?.classList.add('over');
  }
  function up(e) {
    if (drag?.pointer !== e.pointerId) return;
    const { id, moved } = drag;
    end();
    if (!moved) return;
    const arrow = under(e)?.closest('[data-page]');
    if (arrow) return toPage(id, Number(arrow.dataset.page));
    const target = tileAt(under(e));
    if (target) { show(trade(m.list, id, target.camera.id)); focusOn(id); }
  }
  function end() { drag = null; label.hidden = true; clearOver(); }

  function menu(e) {
    const tile = tileAt(e.target);
    e.preventDefault();
    if (tile) size(tile.camera.id);
  }

  /** @returns true when the key was used here. */
  m.key = e => {
    if (e.target.closest?.('button, select, input, dialog')) return false;
    const now = tiles();
    if (e.key === 'Enter' || e.key === ' ') {
      m.picked = m.picked ? null : now[m.focus]?.camera.id ?? null;
      paint();
    } else if (e.key === 'Escape' && m.picked) {
      m.picked = null;
      paint();
    } else if (e.key.startsWith('Arrow')) {
      const to = neighbor(now.map(t => t.rect), m.focus, e.key);
      if (to >= 0 && m.picked) { show(trade(m.list, m.picked, now[to].camera.id)); focusOn(m.picked); }
      else if (to >= 0) { m.focus = to; paint(); }
      else if (pages() > 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const by = e.key === 'ArrowLeft' ? -1 : 1;
        if (m.picked) toPage(m.picked, by);
        else show(m.list, (m.page + by + pages()) % pages());
      }
    } else return false;
    e.preventDefault();
    return true;
  };

  /** ◀ ▶ on the bar: a click looks at another page. */
  m.turn = by => show(m.list, (m.page + by + pages()) % pages());

  const listeners = [[stage, 'pointerdown', down], [stage, 'contextmenu', menu], [window, 'pointermove', move], [window, 'pointerup', up], [window, 'pointercancel', end]];
  for (const [target, type, fn] of listeners) target.addEventListener(type, fn);
  stage.parentNode.classList.add('arranging');

  m.stop = () => {
    end();
    for (const [target, type, fn] of listeners) target.removeEventListener(type, fn);
    stage.parentNode.classList.remove('arranging');
    label.remove();
    for (const t of tiles()) { t.node.classList.remove('focus', 'picked'); t.node.querySelector('.size')?.remove(); }
  };
  m.paint = paint;
  return m;
}
