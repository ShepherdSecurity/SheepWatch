// Fetches the video engine (go2rtc, MIT) for the installer. The download is pinned by SHA-256.
// The .exe is never committed.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipOne } from './unzip.mjs';

const URL_ = 'https://github.com/AlexxIT/go2rtc/releases/download/v1.11.0/go2rtc_win64.zip';
export const SHA256 = '581e7d4974df534c6412bde40b60feca5ac26f38a0491b5be879e8b680626668';
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'go2rtc');

const res = await fetch(URL_);
if (!res.ok) throw new Error(`Download failed: ${res.status}`);
const zip = Buffer.from(await res.arrayBuffer());
const got = createHash('sha256').update(zip).digest('hex');
if (got !== SHA256) throw new Error(`Video engine SHA-256 mismatch: expected ${SHA256}, got ${got}. Not building.`);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'go2rtc.exe'), unzipOne(zip));
console.log('Video engine ready.');
