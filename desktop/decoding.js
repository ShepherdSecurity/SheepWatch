// Which part of the PC turns video into pictures. Graphics cards only have room for so many at once, so
// with many cameras the processor can be the better choice.
export const DECODING = ['auto', 'graphics', 'processor'];
export const decodingOf = config => (DECODING.includes(config?.decoding) ? config.decoding : 'auto');

/** The small pictures are what fills the screen. Without the graphics card, H.265 ones show nothing. */
export const usesH265 = config => !!config?.cameras?.some(c => c.codec === 'H265');
export const NO_PROCESSOR = 'These cameras use H.265, which needs the graphics card. Set their sub stream to H.264 in the recorder to use the processor.';
/** What the app really runs with: a saved Processor only is not used while any camera is H.265. */
export const decodingFor = config => (decodingOf(config) === 'processor' && usesH265(config) ? 'auto' : decodingOf(config));

const activeGpu = info => info?.gpuDevice?.find(g => g.active) ?? info?.gpuDevice?.[0];

/** The driver version(s) on the graphics line, so the log doesn't hide them as addresses. */
export function driverVersions(info) {
  const inName = String(info?.auxAttributes?.glRenderer ?? '').match(/(?<=D3D\d+-)\d+(?:\.\d+){3}/g) ?? [];
  return [activeGpu(info)?.driverVersion, info?.auxAttributes?.driverVersion, ...inName].filter(v => /^\d+(\.\d+)+$/.test(v));
}

/** One line for the log: the graphics card and driver, the decoding setting, and the switches used.
 *  A switch's value is left out when it looks like a folder, which could hold a person's name. */
export function graphicsLine({ info, saved, running, argv = [] }) {
  const gpu = activeGpu(info);
  const hex = n => (Number.isInteger(n) ? n.toString(16).padStart(4, '0') : '?');
  const card = info?.auxAttributes?.glRenderer || (gpu ? `vendor ${hex(gpu.vendorId)} device ${hex(gpu.deviceId)}` : 'unknown');
  const driver = gpu?.driverVersion || info?.auxAttributes?.driverVersion || 'unknown';
  const switches = argv.filter(a => a.startsWith('--')).map(a => (/[\\/]/.test(a) ? a.split('=')[0] : a));
  if (running === 'processor') switches.push('--disable-accelerated-video-decode');
  const setting = saved === running ? saved : `${saved} (running ${running}: H.265 cameras)`;
  return `graphics card: ${card}; driver: ${driver}; video decoding: ${setting}; switches: ${switches.join(' ') || 'none'}`;
}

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
