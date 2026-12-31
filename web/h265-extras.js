// Some recorders (Uniview-made) mix a grid of where things are moving into the video. The video engine passes it
// on with H.265 as its own unit, and once something moves its bytes look like the start of a new picture, which
// stops the decoder. We fill such units with 0xFF. Sizes and times stay the same.

const MDAT = 0x6d646174; // "mdat"

/** Picture slices (0-9, 16-21) and VPS, SPS, PPS, AUD, end, filler and SEI (32-40), all on layer 0. */
function isRealUnit(first, second) {
  const type = (first >> 1) & 0x3f;
  const layer = ((first & 1) << 5) | (second >> 3);
  return layer === 0 && (type <= 9 || (type >= 16 && type <= 21) || (type >= 32 && type <= 40));
}

/** Where each length-prefixed unit sits between start and end, or null if the lengths don't add up exactly. */
function unitsIn(view, start, end) {
  const units = [];
  let at = start;
  while (at < end) {
    if (at + 4 > end) return null;
    const length = view.getUint32(at);
    if (length < 2 || at + 4 + length > end) return null;
    units.push([at + 4, at + 4 + length]);
    at += 4 + length;
  }
  return units;
}

/** Blanks the extra units in one piece of H.265 MP4 (an ArrayBuffer), in place. Returns the same buffer. */
export function blankExtras(data) {
  const view = new DataView(data);
  const bytes = new Uint8Array(data);
  let at = 0;
  while (at + 8 <= bytes.length) {
    const size = view.getUint32(at);
    if (size < 8 || at + size > bytes.length) break;
    if (view.getUint32(at + 4) === MDAT) {
      // A length that doesn't fit means this isn't what we think it is (sound, say): leave all of it alone.
      for (const [start, end] of unitsIn(view, at + 8, at + size) ?? []) {
        if (!isRealUnit(bytes[start], bytes[start + 1])) bytes.fill(0xff, start + 2, end);
      }
    }
    at += size;
  }
  return data;
}
