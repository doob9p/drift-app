/**
 * Status fallback for Codex / Gemini cards whose hooks never arrive (Codex
 * hooks not trusted yet, an older CLI, …). After the user submits a line
 * (Enter), output that keeps coming for `minRunMs` means "running"; `quietMs`
 * without output after that means the CLI wants the user ("waiting" — it can't
 * tell a finished turn from an approval prompt, so it never claims "done").
 * Brief redraws after Enter (picking a menu item, a login screen) don't count.
 * The first real hook for a card turns this off for it.
 */

export type ActivityStatus = "running" | "waiting";

type CardState = {
  armed: boolean;
  hooked: boolean;
  running: boolean;
  /** When output started after the last Enter (null = none yet). */
  firstOutputAt: number | null;
  timer: ReturnType<typeof setTimeout> | null;
};

export function createActivityTracker(opts: {
  quietMs: number;
  /** Output must keep coming this long after Enter to count as a turn. */
  minRunMs: number;
  onStatus: (cardId: string, status: ActivityStatus) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (t: ReturnType<typeof setTimeout>) => void;
}) {
  const now = opts.now ?? (() => Date.now());
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t));
  const cards = new Map<string, CardState>();

  function stopTimer(s: CardState): void {
    if (s.timer) clearTimer(s.timer);
    s.timer = null;
  }

  return {
    /** Start tracking a Codex / Gemini card. */
    watch(cardId: string): void {
      if (!cards.has(cardId)) {
        cards.set(cardId, {
          armed: false,
          hooked: false,
          running: false,
          firstOutputAt: null,
          timer: null,
        });
      }
    },
    unwatch(cardId: string): void {
      const s = cards.get(cardId);
      if (s) stopTimer(s);
      cards.delete(cardId);
    },
    /** A real hook arrived: hooks drive this card from now on. */
    noteHook(cardId: string): void {
      const s = cards.get(cardId);
      if (!s || s.hooked) return;
      s.hooked = true;
      stopTimer(s);
    },
    /** Keys the user typed into the card. Enter starts a turn. */
    noteInput(cardId: string, data: string): void {
      const s = cards.get(cardId);
      if (!s || s.hooked) return;
      if (data.includes("\r")) {
        s.armed = true;
        s.firstOutputAt = null;
      }
    },
    /** Terminal output from the card's CLI. */
    noteOutput(cardId: string): void {
      const s = cards.get(cardId);
      if (!s || s.hooked || !s.armed) return;
      const t = now();
      if (s.firstOutputAt === null) s.firstOutputAt = t;
      if (!s.running && t - s.firstOutputAt >= opts.minRunMs) {
        s.running = true;
        opts.onStatus(cardId, "running");
      }
      stopTimer(s);
      s.timer = setTimer(() => {
        s.timer = null;
        const wasRunning = s.running;
        s.running = false;
        // Wait for the next Enter before treating output as work again
        // (cursor moves and redraws while idle are not a turn).
        s.armed = false;
        s.firstOutputAt = null;
        if (wasRunning) opts.onStatus(cardId, "waiting");
      }, opts.quietMs);
    },
    isHooked(cardId: string): boolean {
      return cards.get(cardId)?.hooked ?? false;
    },
  };
}

export type ActivityTracker = ReturnType<typeof createActivityTracker>;
