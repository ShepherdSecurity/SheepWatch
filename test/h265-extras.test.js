import test from 'node:test';
import assert from 'node:assert/strict';
import { blankExtras } from '../web/h265-extras.js';

// Made-up bytes only.
const u32 = n => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const box = (name, body) => [...u32(8 + body.length), ...Buffer.from(name), ...body];
const unit = bytes => [...u32(bytes.length), ...bytes];
const piece = (...units) => [...box('moof', [1, 2, 3, 4]), ...box('mdat', units.flatMap(unit))];
const run = bytes => [...new Uint8Array(blankExtras(Uint8Array.from(bytes).buffer))];

const extra = [0x15, 0x01, 0, 0, 1, 0, 0]; // type 10, layer 32, holding what reads as a picture start
const blanked = [0x15, 0x01, 255, 255, 255, 255, 255];
const header = (type, layer = 0) => [(type << 1) | (layer >> 5), ((layer & 31) << 3) | 1];
const real = [1, 0, 19, 32, 33, 34, 39, 40].map(type => [...header(type), 0, 0, 1, type]);

test('an extra unit is blanked, header and length kept', () => {
  assert.deepEqual(run(piece(extra)), piece(blanked));
});

test('pictures, VPS, SPS, PPS and SEI are untouched byte for byte', () => {
  assert.deepEqual(run(piece(...real)), piece(...real));
});

test('an extra beside a real picture leaves the picture alone', () => {
  assert.deepEqual(run(piece(real[2], extra, real[0])), piece(real[2], blanked, real[0]));
});

test('reserved types and other layers are blanked', () => {
  for (const [type, layer] of [[10, 0], [22, 0], [41, 0], [1, 1], [1, 32]]) {
    assert.deepEqual(run(piece([...header(type, layer), 7])), piece([...header(type, layer), 255]), `${type}/${layer}`);
  }
});

test('a cut-off or wrong length changes nothing and does not throw', () => {
  const whole = piece(extra);
  const cases = [
    whole.slice(0, -1), // box cut off
    [...box('mdat', [...unit(extra), ...u32(99), 1, 2])], // unit runs past the end
    [...box('mdat', [...unit(extra), 0, 0])], // leftover bytes
    [...box('mdat', [...u32(0), ...unit(extra)])],
    [...u32(0), ...Buffer.from('mdat'), ...unit(extra)],
    [...u32(1), ...Buffer.from('mdat'), ...unit(extra)],
    [1, 2, 3],
    [],
  ];
  for (const bytes of cases) assert.deepEqual(run(bytes), bytes);
});

test('the player cleans H.265 only, for the grid, the big picture and replay alike', async () => {
  // All three are the same player class; this drives its socket handler.
  globalThis.HTMLElement ??= class {};
  const { VideoRTC } = await import('../web/player/video-rtc.js');
  const play = codecs => {
    let listener, got;
    const p = new VideoRTC();
    p.ws = { readyState: 1, addEventListener: (_, fn) => { listener = fn; } };
    p.mode = '';
    globalThis.WebSocket ??= { OPEN: 1 };
    p.onopen();
    p.mseCodecs = codecs;
    p.ondata = data => { got = [...new Uint8Array(data)]; };
    listener({ data: Uint8Array.from(piece(extra)).buffer });
    return got;
  };
  assert.deepEqual(play('video/mp4; codecs="hvc1.1.6.L153.B0"'), piece(blanked));
  assert.deepEqual(play('video/mp4; codecs="hev1.1.6.L153.B0"'), piece(blanked));
  assert.deepEqual(play('video/mp4; codecs="avc1.640029"'), piece(extra));
});
