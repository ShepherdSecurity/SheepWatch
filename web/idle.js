// In kiosk mode the mouse pointer hides after a few seconds without movement.
export function watchIdle(target, set, ms = 4000, timers = globalThis) {
  let timer;
  const wake = () => {
    set(false);
    timers.clearTimeout(timer);
    timer = timers.setTimeout(() => set(true), ms);
  };
  for (const type of ['mousemove', 'mousedown', 'keydown', 'touchstart']) target.addEventListener(type, wake);
  wake();
  return wake;
}
