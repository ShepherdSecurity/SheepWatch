// The small reserve that keeps a live picture smooth: a video that runs dry waits until about a second is
// buffered again, instead of showing each frame the moment it arrives and stopping at the next hiccup.
export const HOLD_SECONDS = 1;

/** How much is ready to play from `time`, and where playing would start (later than `time` after a gap). */
export function ready(buffered, time) {
  let from = null, ahead = 0;
  for (let i = 0; i < buffered.length; i++) {
    const start = buffered.start(i), end = buffered.end(i);
    if (end - 0.05 <= time) continue;
    from ??= Math.max(time, start);
    ahead += end - Math.max(time, start);
  }
  return { from: from ?? time, ahead };
}

/**
 * Holds a video that has run dry until HOLD_SECONDS is ready. It never moves the picture while holding, so
 * the freeze rule still sees a stopped picture. Returns a function that ends any hold.
 * @param onStop  called when a picture that was playing runs dry
 */
export function holdUntilBuffered(video, { seconds = HOLD_SECONDS, every = 100, timers = globalThis, onStop = () => {} } = {}) {
  let timer = null, started = false;
  const end = () => { if (timer !== null) timers.clearInterval(timer); timer = null; };
  const check = () => {
    const { from, ahead } = ready(video.buffered, video.currentTime);
    if (ahead < seconds) return;
    end();
    if (from > video.currentTime) video.currentTime = from;
    video.play()?.catch(() => {});
  };
  video.addEventListener('waiting', () => {
    if (timer !== null || video.seeking) return;
    if (started) onStop();
    video.pause();
    timer = timers.setInterval(check, every);
  });
  video.addEventListener('playing', () => { started = true; });
  video.addEventListener('emptied', () => { end(); started = false; }); // a new connection, not a stop
  return end;
}
