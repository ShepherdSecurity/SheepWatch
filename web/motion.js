// Red boxes around movement, where the recorder says something is moving. The grid arrives inside the H.265
// video (h265-extras.js hands it over before blanking it). It's 22 across and 18 down over the whole picture,
// one byte a cell, row by row from the top left: 0 is still.

/** Seconds the grid runs behind the picture it belongs to. */
export const GRID_LAG = 0.2;
/** A box goes after this many seconds without a new grid. */
export const KEEP = 0.5;
const ACROSS = 22, DOWN = 18, HEADER = 11;
const TICK = 50;
const SVG = 'http://www.w3.org/2000/svg';

/** The cells of one unit from the video, or null when it isn't a motion grid we know. */
export function readGrid(unit) {
  const two = at => (unit[at] << 8) | unit[at + 1];
  const ours = unit.length === HEADER + ACROSS * DOWN && unit[0] === 0x15 && unit[1] === 0x01
    && two(3) === ACROSS && two(5) === DOWN && two(9) === ACROSS * DOWN;
  return ours ? unit.slice(HEADER) : null;
}

/** One box around each group of touching cells (corners count), half a cell of room around it.
 *  @returns {{x, y, w, h}[]} as parts of the picture, 0 to 1 */
export function boxesIn(cells) {
  const done = new Uint8Array(cells.length), boxes = [];
  for (let first = 0; first < cells.length; first++) {
    if (!cells[first] || done[first]) continue;
    let left = ACROSS, right = 0, top = DOWN, bottom = 0;
    const todo = [first];
    done[first] = 1;
    while (todo.length) {
      const at = todo.pop(), x = at % ACROSS, y = Math.floor(at / ACROSS);
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (let j = Math.max(0, y - 1); j <= Math.min(DOWN - 1, y + 1); j++) {
        for (let i = Math.max(0, x - 1); i <= Math.min(ACROSS - 1, x + 1); i++) {
          const near = j * ACROSS + i;
          if (cells[near] && !done[near]) { done[near] = 1; todo.push(near); }
        }
      }
    }
    const x = Math.max(0, left - 0.5), y = Math.max(0, top - 0.5);
    boxes.push({ x: x / ACROSS, y: y / DOWN, w: (Math.min(ACROSS, right + 1.5) - x) / ACROSS, h: (Math.min(DOWN, bottom + 1.5) - y) / DOWN });
  }
  return boxes;
}

/** The grids of one connection, each waiting until its picture is on screen. Times are the video's own, in s. */
export class Motion {
  grids = [];
  seen = false;
  position = null;
  moved = 0;

  /** @param time when the grid's own piece of video plays */
  add(time, cells) {
    this.seen = true;
    this.grids.push({ at: time - GRID_LAG, cells });
    if (this.grids.length > 100) this.grids.shift();
  }

  /** The grid for the picture at `position`, or null. A picture that has stopped moving loses its boxes too. */
  current(position, now) {
    if (position !== this.position) { this.position = position; this.moved = now; }
    const g = this.grids;
    while (g.length > 1 && g[1].at <= position) g.shift();
    const still = now - this.moved > KEEP * 1000;
    return !still && g.length && g[0].at <= position && position - g[0].at <= KEEP ? g[0].cells : null;
  }
}

/** The boxes over one video. The SVG fits itself like the video does, so black bars and resizing need nothing. */
export function boxLayer(picture, video) {
  let svg = null, cells = null, size = '', drawn = '';
  return {
    draw(next) {
      const { videoWidth: w, videoHeight: h } = video;
      const now = w ? `${w} ${h}` : '';
      if (next === cells && now === size) return;
      cells = next; size = now;
      const boxes = next && w ? boxesIn(next) : [];
      const key = boxes.length ? `${now} ${JSON.stringify(boxes)}` : '';
      if (key === drawn) return;
      drawn = key;
      if (!boxes.length) return svg?.replaceChildren();
      if (!svg) {
        svg = document.createElementNS(SVG, 'svg');
        svg.setAttribute('class', 'motion');
        picture.append(svg);
      }
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      svg.replaceChildren(...boxes.map(b => {
        const rect = document.createElementNS(SVG, 'rect');
        for (const [name, value] of [['x', b.x * w], ['y', b.y * h], ['width', b.w * w], ['height', b.h * h]]) rect.setAttribute(name, value);
        return rect;
      }));
    },
    remove() { svg?.remove(); },
  };
}

const waiting = new Set();
let ticker = null;

/** One clock for every picture on screen. Returns a function that leaves it. */
export function onTick(fn) {
  waiting.add(fn);
  ticker ??= setInterval(() => { for (const each of waiting) each(); }, TICK);
  return () => {
    waiting.delete(fn);
    if (!waiting.size) { clearInterval(ticker); ticker = null; }
  };
}
