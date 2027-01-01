// Settings file: written to a temp file then renamed, with the last good copy kept beside it.
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync, openSync, fsyncSync, closeSync } from 'node:fs';
import { dirname } from 'node:path';

export const DEFAULTS = Object.freeze({ version: 1, recorders: [], cameras: [], views: [], perPage: 0, seconds: 15, viewId: null, pin: null, decoding: 'auto', motionBoxes: true });

function read(file) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.cameras)) throw new Error('damaged');
  return data;
}

export function loadConfig(file) {
  for (const [path, from] of [[file, 'file'], [`${file}.bak`, 'backup']]) {
    try { return { config: { ...structuredClone(DEFAULTS), ...read(path) }, from }; } catch { /* try the next one */ }
  }
  return { config: structuredClone(DEFAULTS), from: 'new' };
}

export function saveConfig(file, config) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  // The PIN is one line at the top, so a forgotten one can be deleted by hand without breaking the file.
  const { pin = null, ...rest } = config;
  writeFileSync(tmp, JSON.stringify({ pin, ...rest }, null, 2));
  const fd = openSync(tmp, 'r+');
  try { fsyncSync(fd); } finally { closeSync(fd); }
  try { read(file); copyFileSync(file, `${file}.bak`); } catch { /* a damaged file never replaces the good copy */ }
  renameSync(tmp, file);
}
