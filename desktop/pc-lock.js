// Windows locked: nothing may hold the screens awake, so they can sleep on Windows' own timer.
// SheepWatch never puts them to sleep itself.

/**
 * @param blocker  Electron's powerSaveBlocker
 * @param kiosk    () => whether this is kiosk mode, the only mode that holds the screens awake itself
 * @param tell     (locked) => told once on each change
 */
export function createPcLock({ blocker, kiosk, tell }) {
  let locked = false, held = null;
  /** Holds the screens awake, when this is the time for it. Safe to call any number of times. */
  const hold = () => { if (!locked && kiosk() && held === null) held = blocker.start('prevent-display-sleep'); };
  return {
    hold,
    get locked() { return locked; },
    lock() {
      if (locked) return;
      locked = true;
      if (held !== null) { blocker.stop(held); held = null; }
      tell(true);
    },
    unlock() {
      if (!locked) return;
      locked = false;
      hold();
      tell(false);
    },
  };
}
