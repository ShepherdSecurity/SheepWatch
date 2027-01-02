// Motion reports: the raw movement grids behind the red boxes, saved as text to look into false ones.
// The camera goes by number only.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const KEPT = 20;
const LIMIT = 5e6; // 2 minutes of grids is about 1 MB
const OURS = /^motion-[\d_-]+-cam\d+\.txt$/;

/** Writes one report and removes all but the newest 20. @returns the file's name */
export function saveMotionReport({ dir, number, text, version = '', now = new Date() }) {
  if (typeof text !== 'string' || !text || text.length > LIMIT) throw new Error("There's no motion report to save.");
  const camera = Number.isInteger(number) && number > 0 ? number : 0;
  // The time comes first, so names sort oldest first.
  const name = `motion-${now.toISOString().slice(0, 23).replace('T', '_').replace(/[:.]/g, '-')}-cam${camera}.txt`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `SheepWatch ${version} motion report, camera ${camera || '?'}\n`.replace('  ', ' ') + text);
  for (const old of readdirSync(dir).filter(f => OURS.test(f)).sort().slice(0, -KEPT)) rmSync(join(dir, old), { force: true });
  return name;
}
