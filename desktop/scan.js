// Finds the brand and which channels have a camera. Stops at the first refused login, because many
// recorders lock the account after a few wrong tries.
import { BRANDS, brandById } from './brands.js';
import { describe as rtspDescribe } from './rtsp.js';

export const MESSAGES = {
  unreachable: 'Nothing answered. Check the IP address, that this PC is on the camera network, and that RTSP is turned on in the recorder.',
  refused: "Wrong username or password. SheepWatch stopped after one try so the account doesn't get locked.",
  nopicture: 'The recorder answered but no picture was found. Pick the brand yourself, or use Add by address.',
};
const fail = code => ({ ok: false, code, message: MESSAGES[code] });

export async function scan({ host, port = 554, user = '', password = '', brand = 'auto' }, { describe = rtspDescribe, maxChannels = 128, emptyRun = 32, atOnce = 4 } = {}) {
  const ask = path => describe({ host, port, path, user, password });
  // One request at a time until the login is known to be good.
  let found = null, first = 0;
  const brands = brand === 'auto' ? BRANDS : [brandById(brand)].filter(Boolean);
  search: for (const b of brands) {
    for (let n = 1; n <= (brand === 'auto' ? 8 : 32); n++) {
      const r = await ask(b.small(n));
      if (r.result === 'refused' || r.result === 'unreachable') return fail(r.result);
      if (r.result === 'ok') { found = b; first = n; break search; }
    }
  }
  if (!found) return fail('nopicture');

  const channels = [];
  let next = first, last = first, stop = false, refused = false;
  async function worker() {
    while (!stop && next <= maxChannels && next - last <= emptyRun) {
      const n = next++;
      const r = await ask(found.small(n));
      if (r.result === 'ok') { channels.push({ channel: n, codec: r.codec }); last = Math.max(last, n); }
      if (r.result === 'refused') { stop = true; refused = true; }
    }
  }
  await Promise.all(Array.from({ length: atOnce }, worker));
  channels.sort((a, b) => a.channel - b.channel);
  return {
    ok: true, brand: found.id, brandName: found.name, channels,
    ...(refused ? { warning: 'The recorder refused the login partway, so SheepWatch stopped looking. Check what this user is allowed to view.' } : {}),
  };
}
