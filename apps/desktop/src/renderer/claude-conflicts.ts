/**
 * Same-file edit tracking across Claude cards. Two cards that edited one file
 * within the window are in conflict until the older edit ages out.
 */
export const CONFLICT_WINDOW_MS = 30 * 60 * 1000;

export type ClaudeFileConflict = {
  /** Path as the most recent hook reported it. */
  file: string;
  /** Other card ids that edited this file within the window. */
  others: string[];
};

// macOS / Windows file systems are case-insensitive by default.
const CASE_INSENSITIVE =
  typeof navigator !== "undefined" && /Mac|Win/i.test(navigator.platform);

function keyOf(file: string): string {
  const k = file.replace(/\\/g, "/");
  return CASE_INSENSITIVE ? k.toLowerCase() : k;
}

export function createEditTracker(windowMs = CONFLICT_WINDOW_MS) {
  /** file key → card id → last edit time */
  const edits = new Map<string, Map<string, number>>();
  const display = new Map<string, string>();

  function prune(now = Date.now()): boolean {
    let changed = false;
    for (const [key, byCard] of edits) {
      for (const [cardId, at] of byCard) {
        if (now - at > windowMs) {
          byCard.delete(cardId);
          changed = true;
        }
      }
      if (byCard.size === 0) {
        edits.delete(key);
        display.delete(key);
      }
    }
    return changed;
  }

  return {
    prune,
    /** Record an edit; returns the other cards that touched the same file. */
    record(cardId: string, file: string, now = Date.now()): string[] {
      prune(now);
      const key = keyOf(file);
      let byCard = edits.get(key);
      if (!byCard) {
        byCard = new Map();
        edits.set(key, byCard);
      }
      byCard.set(cardId, now);
      display.set(key, file);
      return [...byCard.keys()].filter((id) => id !== cardId);
    },
    conflictsFor(cardId: string): ClaudeFileConflict[] {
      const out: ClaudeFileConflict[] = [];
      for (const [key, byCard] of edits) {
        if (!byCard.has(cardId) || byCard.size < 2) continue;
        out.push({
          file: display.get(key) ?? key,
          others: [...byCard.keys()].filter((id) => id !== cardId),
        });
      }
      return out.sort((a, b) => a.file.localeCompare(b.file));
    },
    /** Drop a closed card; returns cards whose conflicts changed. */
    forget(cardId: string): string[] {
      const touched = new Set<string>();
      for (const [key, byCard] of edits) {
        if (!byCard.delete(cardId)) continue;
        for (const id of byCard.keys()) touched.add(id);
        if (byCard.size === 0) {
          edits.delete(key);
          display.delete(key);
        }
      }
      return [...touched];
    },
  };
}
