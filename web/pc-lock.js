// Whether Windows is locked. Nothing plays then, so the screens can sleep. A browser or phone never sets it.
const listeners = new Set();

export const pc = {
  locked: false,
  set(locked) {
    if (!!locked === this.locked) return;
    this.locked = !!locked;
    for (const fn of [...listeners]) fn(this.locked);
  },
  /** @returns a function that stops listening */
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
