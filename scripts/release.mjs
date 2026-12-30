// Used by the release workflow: picks this build's version number and writes its list of changes.
// node scripts/release.mjs   → prints the version (or nothing if this commit is already released)
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isNewer } from '../desktop/updates.js';

const TAG = /^v(\d+\.\d+\.\d+)$/;

/** package.json's version when it is ahead (to start 0.3.0 by hand), else one patch after the newest release. */
export function nextVersion(base, tags) {
  const released = tags.map(t => TAG.exec(t)?.[1]).filter(Boolean);
  const newest = released.reduce((a, b) => (isNewer(b, a) ? b : a), '0.0.0');
  if (isNewer(base, newest)) return base;
  const [major, minor, patch] = newest.split('.').map(Number);
  return `${major}.${minor}.${patch + 1}`;
}

/** Commit subjects as a short plain list. */
export function changes(subjects) {
  const lines = subjects.map(s => s.replace(/^Workshop:\s*/i, '').replace(/^SheepWatch:\s*/i, '').trim())
    .filter(s => s && !/^(claim\b|Merge )/i.test(s))
    .map(s => s[0].toUpperCase() + s.slice(1));
  return [...new Set(lines)].slice(0, 8).map(s => `- ${s}`).join('\n') || '- Small fixes';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);
  if (!git('tag', '--points-at', 'HEAD').some(t => TAG.test(t))) {
    const tags = git('tag', '--list', 'v*');
    const version = nextVersion(JSON.parse(readFileSync('package.json', 'utf8')).version, tags);
    const last = git('tag', '--list', 'v*', '--merged', 'HEAD', '--sort=-v:refname').find(t => TAG.test(t));
    writeFileSync('build/release-notes.md', `${changes(git('log', '--format=%s', ...(last ? [`${last}..HEAD`] : ['-8'])))}\n`);
    console.log(version);
  }
}
