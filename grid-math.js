// Works out where each camera goes so the screen is full, with no empty boxes.
// Everything is measured in fractions of the screen (0 to 1).

const PICTURE = 16 / 9;

function pack(cols, rows, sizes) {
  const used = Array.from({ length: rows }, () => Array(cols).fill(false));
  const out = [];
  for (const s of sizes) {
    let spot = null;
    for (let r = 0; r + s <= rows && !spot; r++)
      for (let c = 0; c + s <= cols && !spot; c++) {
        let free = true;
        for (let y = r; y < r + s && free; y++) for (let x = c; x < c + s; x++) if (used[y][x]) { free = false; break; }
        if (free) spot = { c, r };
      }
    if (!spot) return null;
    for (let y = spot.r; y < spot.r + s; y++) for (let x = spot.c; x < spot.c + s; x++) used[y][x] = true;
    out.push({ ...spot, s });
  }
  return out;
}

/**
 * @param n      cameras on this page
 * @param aspect screen width / height
 * @param want   how many cameras were marked "larger"
 * @returns {{tiles:{x,y,w,h,s}[], cols, rows}} larger tiles come first
 */
export function computeLayout(n, aspect = PICTURE, want = 0) {
  if (n < 1) return { tiles: [], cols: 0, rows: 0 };
  want = Math.min(want, 3, n - 1);
  const pictureW = (cols, rows) => Math.min(1 / cols, (PICTURE / aspect) / rows); // as a share of screen width
  let plain = 0;
  for (let cols = 1; cols <= n; cols++) plain = Math.max(plain, pictureW(cols, Math.ceil(n / cols)));

  let best = null;
  const maxLarge = Math.max(3, want);
  for (let cols = 1; cols <= n + 3; cols++)
    for (let rows = 1; rows <= n + 3; rows++) {
      const spare = cols * rows - n;
      if (spare < 0) continue;
      const w = pictureW(cols, rows);
      if (w < plain * (want ? 0.6 : 0.74)) continue; // never shrink everyone much just to fill a corner
      for (const huge of [0, 1])
        for (let large = 0; large <= maxLarge && huge + large <= n; large++) {
          const left = spare - huge * 8 - large * 3;
          if (left < 0 || left >= cols) continue; // a whole empty row is never right
          const placed = pack(cols, rows, [...Array(huge).fill(3), ...Array(large).fill(2), ...Array(n - huge - large).fill(1)]);
          if (!placed) continue;
          const picture = (cols * rows - left) * w * w * aspect / PICTURE; // share of the screen showing video
          const missing = Math.max(0, want - huge - large);
          // A full screen beats slightly bigger pictures with a hole; fewer odd sizes beats more.
          const score = picture - (left ? 0.2 + left * 0.03 : 0) - missing * 0.3 - huge * 0.03 - large * 0.02 - rows * 1e-4;
          if (!best || score > best.score + 1e-9) best = { score, cols, rows, placed, left };
        }
    }
  const { cols, rows, placed, left } = best;
  // Cameras in a short last row are centered instead of leaving a hole at the end.
  const last = placed.filter(t => t.r + t.s === rows);
  const shift = left && last.every(t => t.s === 1 && t.c < cols - left) ? left / 2 : 0;
  return {
    cols, rows,
    tiles: placed.map(t => ({
      x: (t.c + (shift && t.r === rows - 1 ? shift : 0)) / cols, y: t.r / rows, w: t.s / cols, h: t.s / rows, s: t.s,
    })),
  };
}

/** Splits cameras into pages; marked ones go first on their own page. */
export function makePages(cameras, perPage) {
  const size = perPage > 0 ? perPage : cameras.length || 1;
  const pages = [];
  for (let i = 0; i < cameras.length; i += size) {
    const p = cameras.slice(i, i + size);
    pages.push([...p.filter(c => c.big), ...p.filter(c => !c.big)]);
  }
  return pages;
}
