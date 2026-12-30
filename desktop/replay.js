// Asking a recorder for its recording. Times in the address are Unix seconds (UTC), so the time zone and the
// hour the clocks change don't matter.
import { describe as rtspDescribe } from './rtsp.js';
import { recorderAddress, streamAddress } from './addresses.js';

/** The stretch from `secondsBack` ago, up to `length` seconds long and never into the future. */
export function replaySpan(now, secondsBack, length = secondsBack) {
  const back = Math.max(1, Math.round(secondsBack));
  const end = Math.floor(now / 1000);
  const begin = end - back;
  return { begin, end: Math.min(end, begin + Math.max(1, Math.round(length))) };
}

export const WHY = {
  brand: "Replay isn't available for this brand yet.",
  password: 'The recorder refused the password. Type it again in Setup.',
  allowed: "This user isn't allowed to play recordings. Give the recorder's user playback permission.",
  nothing: 'The recorder has no recording at that time.',
  busy: 'The recorder is busy. Try again in a minute.',
  unreachable: "The recorder didn't answer.",
};

/**
 * Asks once whether the recording is there, before anything else opens it.
 * @returns {Promise<{ok:true, codec, url} | {ok:false, message, refused?:true}>} url holds the password
 */
export async function askReplay({ host, port, user, password, brand, channel, begin, end, describe = rtspDescribe }) {
  if (!brand?.replay) return { ok: false, message: WHY.brand };
  const address = recorderAddress({ host, port }, brand.replay(channel, begin, end));
  const url = new URL(address);
  const answer = await describe({ host: url.hostname.replace(/^\[|\]$/g, ''), port, path: url.pathname, user, password });
  if (answer.result === 'ok') return { ok: true, codec: answer.codec, url: streamAddress(address, user, password) };
  if (answer.result === 'refused') return { ok: false, message: WHY.password, refused: true };
  if (answer.result === 'unreachable') return { ok: false, message: WHY.unreachable };
  if (answer.status === 403) return { ok: false, message: WHY.allowed };
  if (answer.status === 453 || answer.status === 503) return { ok: false, message: WHY.busy };
  return { ok: false, message: WHY.nothing };
}
