// Camera addresses typed by hand, and the addresses built for the engine. Saved addresses never hold a login.
import { isCameraAddress } from './engine-config.js';

/** Splits a pasted address into a clean address and its login. Throws with a plain message. */
export function cleanAddress(text) {
  const typed = String(text ?? '').trim();
  if (!isCameraAddress(typed)) throw new Error('Only addresses starting with rtsp://, rtsps:// or rtspx:// can be added.');
  let url;
  try { url = new URL(typed); } catch { throw new Error("That address isn't readable. A password with @ : / # ? or % goes in the password box, not in the address."); }
  if (!url.hostname) throw new Error('That address has no IP address or name in it.');
  const user = decodeURIComponent(url.username), password = decodeURIComponent(url.password);
  url.username = ''; url.password = ''; url.hash = '';
  // UniFi Protect's own link needs the engine's rtspx form.
  if (url.protocol === 'rtsps:' && url.port === '7441' && url.searchParams.has('enableSrtp')) {
    url = new URL(`rtspx://${url.host}${url.pathname}`);
  }
  return { address: url.href, user, password };
}

export function recorderAddress({ host, port }, path) {
  return `rtsp://${host.includes(':') ? `[${host}]` : host}:${port}${path}`;
}

/** The address the engine opens: login put back (percent-encoded), video only, never the talk-back channel. */
export function streamAddress(address, user, password) {
  const login = user ? `${encodeURIComponent(user)}${password ? `:${encodeURIComponent(password)}` : ''}@` : '';
  return address.replace('://', `://${login}`) + '#media=video#backchannel=0';
}

export function cleanHost(text) {
  const host = String(text ?? '').trim().replace(/^\[|\]$/g, '');
  if (!/^[A-Za-z0-9.:_-]+$/.test(host) || host.includes('//')) throw new Error("Type just the recorder's IP address or name.");
  return host;
}
