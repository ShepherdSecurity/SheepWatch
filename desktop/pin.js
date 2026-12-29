// The optional setup PIN: stored only as a salted hash; five wrong tries means a 30 s wait.
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export function makePin(pin) {
  if (!/^\d{4,12}$/.test(String(pin))) throw new Error('A PIN is 4 to 12 digits.');
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(String(pin), salt, 32).toString('hex')}`;
}

export function matches(stored, pin) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const want = Buffer.from(hash, 'hex');
  const got = scryptSync(String(pin), Buffer.from(salt, 'hex'), 32);
  return want.length === got.length && timingSafeEqual(want, got);
}

export class PinGate {
  constructor(now = Date.now) { this.now = now; this.wrong = 0; this.until = 0; }

  /** Returns nothing when the PIN is right, else throws with what to say. */
  check(stored, pin) {
    const left = this.until - this.now();
    if (left > 0) throw new Error(`Too many wrong tries. Wait ${Math.ceil(left / 1000)} s.`);
    if (matches(stored, pin)) { this.wrong = 0; return; }
    if (++this.wrong >= 5) { this.wrong = 0; this.until = this.now() + 30000; throw new Error('Too many wrong tries. Wait 30 s.'); }
    throw new Error('Wrong PIN.');
  }
}
