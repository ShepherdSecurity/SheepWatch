// The rules of arranging cameras on the live screen. No page and no files, so both the screen and the app use them.
import { viewCameras } from './wall-logic.js';
import { makePages } from './grid-math.js';

/** A view's cameras in its own order and sizes. A view that was never arranged follows "All cameras". */
export function viewList(cameras, view) {
  const list = viewCameras(cameras, view);
  const layout = view?.layout;
  if (!layout) return list;
  const at = new Map(layout.order.map((id, i) => [id, i]));
  const large = new Set(layout.large);
  // Cameras added since go to the end and keep their own size.
  return list.map(c => (at.has(c.id) ? { ...c, big: large.has(c.id) } : c))
    .sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity) || 0);
}

export const layoutOf = list => ({ order: list.map(c => c.id), large: list.filter(c => c.big).map(c => c.id) });

/** Two cameras trade places. The size stays with the spot, so nothing else on the screen moves. */
export function trade(list, a, b) {
  const i = list.findIndex(c => c.id === a), j = list.findIndex(c => c.id === b);
  if (i < 0 || j < 0 || i === j) return list;
  const out = [...list];
  out[i] = { ...list[j], big: list[i].big };
  out[j] = { ...list[i], big: list[j].big };
  return out;
}

export const toggleLarge = (list, id) => list.map(c => (c.id === id ? { ...c, big: !c.big } : c));

/** Moves a camera a page back or on: it trades with the camera in the same spot there. */
export function movePage(list, perPage, id, by) {
  const pages = makePages(list, perPage);
  const from = pages.findIndex(p => p.some(c => c.id === id));
  if (from < 0 || pages.length < 2) return { list, page: Math.max(0, from) };
  const page = (((from + by) % pages.length) + pages.length) % pages.length;
  const spot = pages[from].findIndex(c => c.id === id);
  const other = pages[page][Math.min(spot, pages[page].length - 1)];
  return { list: trade(list, id, other.id), page };
}

/** The spot next to spot i for an arrow key, or -1 at the edge of the screen. */
export function neighbor(rects, i, key) {
  const [axis, sign] = { ArrowLeft: ['x', -1], ArrowRight: ['x', 1], ArrowUp: ['y', -1], ArrowDown: ['y', 1] }[key] ?? [];
  if (!axis || !rects[i]) return -1;
  const mid = r => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  const here = mid(rects[i]), side = axis === 'x' ? 'y' : 'x', size = axis === 'x' ? 'w' : 'h';
  let best = -1, score = Infinity;
  rects.forEach((r, j) => {
    const there = mid(r);
    const ahead = (there[axis] - here[axis]) * sign;
    // It has to be past this spot's edge, not just a little off centre.
    if (j === i || ahead <= rects[i][size] / 2) return;
    const s = ahead + Math.abs(there[side] - here[side]) * 2;
    if (s < score) { score = s; best = j; }
  });
  return best;
}

/**
 * Saves one view's arrangement (viewId null is "All cameras") into {cameras, views}, changing both in place.
 * Other views don't move: before "All cameras" changes, each view still following it keeps what it has now.
 */
export function applyArrangement(data, viewId, layout) {
  const known = new Set(data.cameras.map(c => c.id));
  const order = [...new Set(layout?.order ?? [])].filter(id => known.has(id));
  const large = order.filter(id => layout.large?.includes(id));
  if (!order.length) return;
  if (viewId !== null) {
    const view = data.views.find(v => v.id === viewId);
    if (view) view.layout = { order, large };
    return;
  }
  for (const view of data.views) view.layout ??= layoutOf(viewList(data.cameras, view));
  const byId = new Map(data.cameras.map(c => [c.id, c]));
  const moved = order.map(id => ({ ...byId.get(id), big: large.includes(id) }));
  data.cameras.splice(0, data.cameras.length, ...moved, ...data.cameras.filter(c => !order.includes(c.id)));
}
