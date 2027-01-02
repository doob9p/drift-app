/** Far longer than a few frames take, short enough not to be noticed. */
const NO_FRAMES_MS = 500;

/**
 * Waits for `n` animation frames, but not forever: a hidden, covered or locked
 * window gets none, and a session opened from the phone must still finish.
 */
export function waitFrames(n: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, NO_FRAMES_MS);
    const next = (left: number) => {
      if (left > 0) {
        requestAnimationFrame(() => next(left - 1));
        return;
      }
      clearTimeout(timer);
      resolve();
    };
    next(n);
  });
}
