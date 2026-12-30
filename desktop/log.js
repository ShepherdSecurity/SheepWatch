// sheepwatch.log: what the app and the video engine said, kept to two files of 5 MB. No names, addresses
// or passwords go into it.
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { redact } from './engine.js';

export const LOG_LIMIT = 5 * 1024 * 1024;
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** @param hidden private words (names, hosts, users, passwords)
 *  @param versions driver versions in this text to leave readable: four numbers look like an IP address.
 *  Only pass what the graphics card itself reported. A private word is still removed first. */
export function scrub(text, hidden = [], versions = []) {
  let out = redact(text)
    .replace(/\b((?:rtsp|rtsps|rtspx):\/\/)[^\s"']+/gi, '$1[address]')
    .replace(/(authorization:\s*).*/gi, '$1[removed]');
  // Longest first, so a name that holds a shorter one goes whole. One or two letters would eat the text.
  for (const word of [...new Set(hidden.map(String))].filter(w => w.length > 2).sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(escape(word), 'gi'), '[removed]');
  }
  const kept = [];
  for (const v of new Set(versions)) {
    out = out.replace(new RegExp(`(?<![\\d.])${escape(v)}(?!\\d|\\.\\d)`, 'g'), () => `\u0000${kept.push(v) - 1}\u0000`);
  }
  return out
    .replace(/\b(?!127\.0\.0\.1\b)(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?/g, '[address]')
    .replace(/\[[0-9a-f]*:[0-9a-f:.]+(?:%\w+)?\](?::\d+)?/gi, '[address]')
    .replace(/(?<![\w:])(?:[0-9a-f]{1,4}:){2,7}:?(?:[0-9a-f]{1,4})?(?=[\s,"']|$)(?<!\d\d:\d\d:\d\d)/gi, '[address]')
    .replace(/\u0000(\d+)\u0000/g, (_m, i) => kept[i]);
}

/** @returns a function that writes one message. It never throws: a full disk must not stop the cameras. */
export function createLog({ file, limit = LOG_LIMIT, hidden = () => [], now = () => new Date(), echo = line => console.log(line) }) {
  return (message, versions) => {
    try {
      let words = [];
      try { words = hidden(); } catch { /* settings unreadable */ }
      const line = `${now().toISOString()} ${scrub(String(message).trimEnd(), words, versions)}`;
      echo(line);
      mkdirSync(dirname(file), { recursive: true });
      let size = 0;
      try { size = statSync(file).size; } catch { /* new file */ }
      if (size + Buffer.byteLength(line) + 1 > limit) renameSync(file, file.replace(/(\.log)?$/, '.old.log'));
      appendFileSync(file, `${line}\n`);
    } catch { /* nothing to be done */ }
  };
}
