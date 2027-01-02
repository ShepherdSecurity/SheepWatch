// Red boxes around movement, where the recorder says something is moving. The grid arrives inside the H.265
// video (h265-extras.js hands it over before blanking it). It's 22 across and 18 down over the whole picture,
// one byte a cell, row by row from the top left: 0 is still.

/** Seconds the grid runs behind the picture it belongs to. */
export const GRID_LAG = 0.2;
/** A box goes after this many seconds without a new grid. */
export const KEEP = 0.5;
/** Movement is only drawn when it carries on: this many grids either side are looked at. */
const AROUND = 2;
/** How many cells a group may have moved for each grid in between. */
const REACH = 2;
/** How long each camera's grids are kept for the motion report. */
export const REPORT_FOR = 2 * 60 * 1000;
const ACROSS = 22, DOWN = 18, HEADER = 11;
const STILL = new Uint8Array(ACROSS * DOWN);
const TICK = 50;
const SVG = 'http://www.w3.org/2000/svg';

/** The cells of one unit from the video, or null when it isn't a motion grid we know. */
export function readGrid(unit) {
  const two = at => (unit[at] << 8) | unit[at + 1];
  const ours = unit.length === HEADER + ACROSS * DOWN && unit[0] === 0x15 && unit[1] === 0x01
    && two(3) === ACROSS && two(5) === DOWN && two(9) === ACROSS * DOWN;
  return ours ? unit.slice(HEADER) : null;
}

/** The groups of touching cells (corners count), each with the cells it's made of and its edges. */
function groupsIn(cells) {
  const done = new Uint8Array(cells.length), groups = [];
  for (let first = 0; first < cells.length; first++) {
    if (!cells[first] || done[first]) continue;
    const group = { cells: [], left: ACROSS, right: 0, top: DOWN, bottom: 0 };
    const todo = [first];
    done[first] = 1;
    while (todo.length) {
      const at = todo.pop(), x = at % ACROSS, y = Math.floor(at / ACROSS);
      group.cells.push(at);
      group.left = Math.min(group.left, x); group.right = Math.max(group.right, x);
      group.top = Math.min(group.top, y); group.bottom = Math.max(group.bottom, y);
      for (let j = Math.max(0, y - 1); j <= Math.min(DOWN - 1, y + 1); j++) {
        for (let i = Math.max(0, x - 1); i <= Math.min(ACROSS - 1, x + 1); i++) {
          const near = j * ACROSS + i;
          if (cells[near] && !done[near]) { done[near] = 1; todo.push(near); }
        }
      }
    }
    groups.push(group);
  }
  return groups;
}

/** One box around each group, half a cell of room around it.
 *  @returns {{x, y, w, h}[]} as parts of the picture, 0 to 1 */
export function boxesIn(cells) {
  return groupsIn(cells).map(({ left, right, top, bottom }) => {
    const x = Math.max(0, left - 0.5), y = Math.max(0, top - 0.5);
    return { x: x / ACROSS, y: y / DOWN, w: (Math.min(ACROSS, right + 1.5) - x) / ACROSS, h: (Math.min(DOWN, bottom + 1.5) - y) / DOWN };
  });
}

/** Whether anything moves in `cells` within `reach` cells (across or down) of the group. */
function near(group, cells, reach) {
  return group.cells.some(at => {
    const x = at % ACROSS, y = Math.floor(at / ACROSS);
    for (let j = Math.max(0, y - reach); j <= Math.min(DOWN - 1, y + reach); j++) {
      for (let i = Math.max(0, x - reach); i <= Math.min(ACROSS - 1, x + reach); i++) if (cells[j * ACROSS + i]) return true;
    }
    return false;
  });
}

/** The groups of grid `i` worth drawing: ones with movement near them in a grid just before or after. A flash
 *  in one grid alone is night-vision grain, snow or a change of light.
 *  @param grids cells of one connection, in order; the ones after `i` may not have arrived yet */
function carried(grids, i) {
  return groupsIn(grids[i]).filter(group => {
    for (let d = -AROUND; d <= AROUND; d++) if (d && grids[i + d] && near(group, grids[i + d], Math.abs(d) * REACH)) return true;
    return false;
  });
}

/** Grid `i` with only those groups left in it. The grid itself when nothing had to go. */
export function steady(grids, i) {
  const cells = grids[i], keep = carried(grids, i);
  const moving = keep.reduce((n, g) => n + g.cells.length, 0);
  if (!moving) return STILL;
  if (moving === cells.reduce((n, cell) => n + (cell ? 1 : 0), 0)) return cells;
  const out = new Uint8Array(cells.length);
  for (const group of keep) for (const at of group.cells) out[at] = cells[at];
  return out;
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

  /** What to draw on the picture at `position`, or null when there's no grid for it. A picture that has stopped
   *  moving loses its boxes too. */
  current(position, now) {
    if (position !== this.position) { this.position = position; this.moved = now; }
    const g = this.grids;
    while (g.length > AROUND + 1 && g[AROUND + 1].at <= position) g.shift(); // the ones before are still needed
    let i = -1;
    while (i + 1 < g.length && g[i + 1].at <= position) i++;
    if (now - this.moved > KEEP * 1000 || i < 0 || position - g[i].at > KEEP) return null;
    // Worked out again when a later grid has arrived since.
    const grid = g[i], after = Math.min(AROUND, g.length - 1 - i);
    if (grid.after !== after) Object.assign(grid, { after, shown: steady(g.slice(0, i + after + 1).map(each => each.cells), i) });
    return grid.shown;
  }
}

/** The last 2 minutes of one picture's grids, as they came, for the motion report. */
export class History {
  list = [];

  /** @param link the connection the grid came on: grids of different ones aren't compared */
  add(now, cells, link) {
    this.list.push({ now, cells, link });
    this.trim(now);
  }

  trim(now) {
    while (this.list.length && now - this.list[0].now > REPORT_FOR) this.list.shift();
  }

  get newest() { return this.list.at(-1)?.now ?? 0; }

  /** One line a grid: the time, the groups the filter lets through, and all the cells as 2 hex digits each.
   *  @returns '' when there's nothing to report */
  text(now) {
    this.trim(now);
    const runs = [];
    for (const each of this.list) {
      if (runs.at(-1)?.[0].link !== each.link) runs.push([]);
      runs.at(-1).push(each);
    }
    const two = (n, wide = 2) => String(n).padStart(wide, '0');
    const clock = t => { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${two(d.getMilliseconds(), 3)}`; };
    const span = (from, to) => (from === to ? `${from}` : `${from}-${to}`);
    const lines = runs.flatMap((run, n) => {
      const grids = run.map(each => each.cells);
      return run.map((each, i) => {
        const drawn = carried(grids, i).map(g => `x${span(g.left, g.right)} y${span(g.top, g.bottom)}`).join(', ');
        return [clock(each.now), n + 1, drawn || 'none', Array.from(each.cells, c => c.toString(16).padStart(2, '0')).join('')].join('\t');
      });
    });
    if (!lines.length) return '';
    return [`Grids ${ACROSS} across and ${DOWN} down, row by row from the top left, 00 is still.`,
      'Columns: time, connection, groups drawn (columns x, rows y, counted from 0), cells before the filter.', ...lines].join('\n') + '\n';
  }
}

const histories = new Map(); // by picture: the camera's id and its quality letter

export function history(key) {
  let h = histories.get(key);
  if (!h) histories.set(key, h = new History());
  return h;
}

/** The report text for one camera: from its small picture, or from the big one when only that is coming in. */
export function motionText(cameraId, now = Date.now()) {
  const small = history(`${cameraId}s`), big = history(`${cameraId}f`);
  return (now - small.newest < 5000 || small.newest >= big.newest ? small : big).text(now);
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
