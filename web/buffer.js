// The small reserve that keeps a live picture smooth: a video that runs dry waits until about a second is
// buffered again, instead of showing each frame the moment it arrives and stopping at the next hiccup.
export const HOLD_SECONDS = 1;
// A camera that keeps running dry gets a slightly bigger one: a step more for each stop soon after another.
export const HOLD_MORE = 0.5, HOLD_MOST = 2, HOLD_MEMORY = 60000;

// Uneven delivery is normal, and speeding up for it drops frames. So a picture only speeds up when it is well
// behind live, keeps going until it's back near the reserve, and jumps if it gets further behind than that.
export const CATCH_UP_FROM = 4, CATCH_UP_TO = 2, JUMP_SECONDS = 5, CATCH_UP_RATE = 1.05;

/** The speed to play at, `gap` seconds behind the newest video, when now playing at `rate`. */
export function catchUpRate(gap, rate) {
  if (gap > CATCH_UP_FROM) return CATCH_UP_RATE;
  return gap <= CATCH_UP_TO ? 1 : rate;
}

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
 * Holds a video that has run dry until HOLD_SECONDS is ready (more if it keeps happening). It never moves the picture while holding, so
 * the freeze rule still sees a stopped picture. Returns a function that ends any hold.
 * @param onStop  called when a picture that was playing runs dry
 */
export function holdUntilBuffered(video, { seconds = HOLD_SECONDS, every = 100, timers = globalThis, onStop = () => {}, clock = () => Date.now() } = {}) {
  let timer = null, started = false, hold = seconds, stopped = null;
  const end = () => { if (timer !== null) timers.clearInterval(timer); timer = null; };
  const check = () => {
    const { from, ahead } = ready(video.buffered, video.currentTime);
    if (ahead < hold) return;
    end();
    if (from > video.currentTime) video.currentTime = from;
    video.play()?.catch(() => {});
  };
  video.addEventListener('waiting', () => {
    if (timer !== null || video.seeking) return;
    if (started) {
      const now = clock();
      hold = stopped !== null && now - stopped < HOLD_MEMORY ? Math.max(seconds, Math.min(HOLD_MOST, hold + HOLD_MORE)) : seconds;
      stopped = now;
      onStop();
    }
    video.pause();
    timer = timers.setInterval(check, every);
  });
  video.addEventListener('playing', () => { started = true; });
  video.addEventListener('emptied', () => { end(); started = false; }); // a new connection, not a stop
  return end;
}
