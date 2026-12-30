// Which part of the PC turns video into pictures. Graphics cards only have room for so many at once, so
// with many cameras the processor can be the better choice.
export const DECODING = ['auto', 'graphics', 'processor'];
export const decodingOf = config => (DECODING.includes(config?.decoding) ? config.decoding : 'auto');

/** Must run before the app is ready. Automatic starts with the graphics card. */
export function applyDecoding(setting, commandLine) {
  if (setting === 'processor') commandLine.appendSwitch('disable-accelerated-video-decode');
}

/** Reads Chromium's media log (DevTools "Media" messages) to learn what decodes each video. */
export class Decoders {
  players = new Map();

  take(method, { playerId, properties = [], events = [] } = {}) {
    if (method !== 'Media.playerPropertiesChanged' && method !== 'Media.playerEventsAdded') return;
    const p = this.players.get(playerId) ?? {};
    this.players.set(playerId, p);
    for (const { name, value } of properties) if (name === 'kIsPlatformVideoDecoder') p.hardware = value === 'true';
    for (const { value } of events) {
      let e;
      try { e = JSON.parse(value); } catch { continue; }
      if (e.event === 'kLoad') p.url = e.url;
      if (e.event === 'kWebMediaPlayerDestroyed') this.players.delete(playerId);
    }
  }

  clear() { this.players.clear(); }

  /** [video address, on the graphics card] for every video that's known. */
  list() {
    return [...this.players.values()].filter(p => p.url && typeof p.hardware === 'boolean').map(p => [p.url, p.hardware]);
  }
}
