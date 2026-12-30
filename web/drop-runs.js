// Dropped frames one at a time or in a row. The browser only gives a count, so this watches the times of the
// frames it did show: a hole in them is a run of frames nobody saw. A lost single frame isn't visible, five are.

export class DropRuns {
  constructor() { this.reset(); }

  /** After a seek or a new connection the next frame has nothing to be compared with. */
  reset() { this.last = null; this.steps = []; this.longest = 0; }

  /** @param time the frame's own time in seconds, @param shown frames shown so far */
  frame(time, shown) {
    const last = this.last;
    this.last = { time, shown };
    if (!last || time <= last.time) return;
    const count = shown - last.shown, step = time - last.time;
    if (count === 1) { this.steps.push(step); if (this.steps.length > 31) this.steps.shift(); }
    if (this.steps.length < 5) return;
    // The usual step between frames; a camera's own frame rate, whatever it is.
    const usual = [...this.steps].sort((a, b) => a - b)[this.steps.length >> 1];
    // Frames shown without this being told don't count as missing.
    this.longest = Math.max(this.longest, Math.round(step / usual) - Math.max(1, count));
  }

  /** The longest hole, in frames, since the last call. */
  take() { const n = this.longest; this.longest = 0; return n; }

  /** Follows a video element, where the browser can say which frames it showed. */
  watch(video) {
    if (!video.requestVideoFrameCallback) return;
    const next = (now, frame) => { this.frame(frame.mediaTime, frame.presentedFrames); video.requestVideoFrameCallback(next); };
    video.requestVideoFrameCallback(next);
    for (const name of ['seeking', 'emptied']) video.addEventListener(name, () => { this.last = null; });
  }
}
