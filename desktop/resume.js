// What was on screen when an update restarted SheepWatch, so it comes back the same way. Read once.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';

export const RESUME_FOR = 30 * 60 * 1000; // an older note is from an update that never happened

export function saveResume(file, { kiosk = false, viewId = null } = {}, now = Date.now()) {
  writeFileSync(file, JSON.stringify({ kiosk, viewId, at: now }));
}

export function dropResume(file) {
  try { rmSync(file, { force: true }); } catch { /* it expires anyway */ }
}

export function takeResume(file, now = Date.now()) {
  let data = null;
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
  dropResume(file);
  if (!(now - data?.at >= 0 && now - data.at < RESUME_FOR)) return null;
  return { kiosk: data.kiosk === true, viewId: typeof data.viewId === 'string' || Number.isInteger(data.viewId) ? data.viewId : null };
}
