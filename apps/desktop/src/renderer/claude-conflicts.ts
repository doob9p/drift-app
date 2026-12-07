/**
 * Same-file edit tracking across Claude cards. Two cards that edited one file
 * within the window are in conflict until the older edit ages out.
 */
export const CONFLICT_WINDOW_MS = 30 * 60 * 1000;

/** One change a Claude edit hook reported (Write: old is empty, new is the file). */
export type EditHunk = { old: string; new: string; write?: boolean };

export type CardEdits = { cardId: string; at: number; hunks: EditHunk[] };

const MAX_HUNKS_PER_CARD = 30;
const MAX_HUNK_CHARS = 8000;

function clip(text: string): string {
  return text.length > MAX_HUNK_CHARS
    ? `${text.slice(0, MAX_HUNK_CHARS)}\n…`
    : text;
}

/** Hunks from a PostToolUse hook body (Edit / MultiEdit / Write). */
export function extractEditHunks(raw: unknown): EditHunk[] {
  if (!raw || typeof raw !== "object") return [];
  const o = raw as Record<string, unknown>;
  const input =
    o.tool_input && typeof o.tool_input === "object"
      ? (o.tool_input as Record<string, unknown>)
      : null;
  if (!input) return [];
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  switch (o.tool_name) {
    case "Edit":
      return [{ old: clip(str(input.old_string)), new: clip(str(input.new_string)) }];
    case "MultiEdit":
      return Array.isArray(input.edits)
        ? input.edits
            .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
            .map((e) => ({ old: clip(str(e.old_string)), new: clip(str(e.new_string)) }))
        : [];
    case "Write":
      return [{ old: "", new: clip(str(input.content)), write: true }];
    default:
      return [];
  }
}

export type DiffLine = { op: " " | "-" | "+"; text: string };

/** Line diff (LCS). Falls back to all-removed / all-added past ~4M cells. */
export function lineDiff(oldText: string, newText: string): DiffLine[] {
  const a = oldText ? oldText.split("\n") : [];
  const b = newText ? newText.split("\n") : [];
  if (a.length * b.length > 4_000_000) {
    return [
      ...a.map((text) => ({ op: "-" as const, text })),
      ...b.map((text) => ({ op: "+" as const, text })),
    ];
  }
  const n = a.length;
  const m = b.length;
  // lcs[i][j] = LCS length of a[i..] and b[j..]
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] =
        a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ op: " ", text: a[i]! });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      out.push({ op: "-", text: a[i++]! });
    } else {
      out.push({ op: "+", text: b[j++]! });
    }
  }
  while (i < n) out.push({ op: "-", text: a[i++]! });
  while (j < m) out.push({ op: "+", text: b[j++]! });
  return out;
}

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
  /** file key → card id → hunks (oldest first) */
  const hunks = new Map<string, Map<string, EditHunk[]>>();

  function prune(now = Date.now()): boolean {
    let changed = false;
    for (const [key, byCard] of edits) {
      for (const [cardId, at] of byCard) {
        if (now - at > windowMs) {
          byCard.delete(cardId);
          hunks.get(key)?.delete(cardId);
          changed = true;
        }
      }
      if (byCard.size === 0) {
        edits.delete(key);
        display.delete(key);
        hunks.delete(key);
      }
    }
    return changed;
  }

  return {
    prune,
    /** Record an edit; returns the other cards that touched the same file. */
    record(
      cardId: string,
      file: string,
      now = Date.now(),
      added: EditHunk[] = []
    ): string[] {
      prune(now);
      const key = keyOf(file);
      if (added.length) {
        let byCardHunks = hunks.get(key);
        if (!byCardHunks) hunks.set(key, (byCardHunks = new Map()));
        const list = [...(byCardHunks.get(cardId) ?? []), ...added];
        byCardHunks.set(cardId, list.slice(-MAX_HUNKS_PER_CARD));
      }
      let byCard = edits.get(key);
      if (!byCard) {
        byCard = new Map();
        edits.set(key, byCard);
      }
      byCard.set(cardId, now);
      display.set(key, file);
      return [...byCard.keys()].filter((id) => id !== cardId);
    },
    /** Every card's recorded changes to `file`, oldest edit first. */
    editsFor(file: string): CardEdits[] {
      const key = keyOf(file);
      const byCard = edits.get(key);
      if (!byCard) return [];
      return [...byCard.entries()]
        .map(([cardId, at]) => ({
          cardId,
          at,
          hunks: hunks.get(key)?.get(cardId) ?? [],
        }))
        .sort((x, y) => x.at - y.at);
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
        hunks.get(key)?.delete(cardId);
        for (const id of byCard.keys()) touched.add(id);
        if (byCard.size === 0) {
          edits.delete(key);
          display.delete(key);
          hunks.delete(key);
        }
      }
      return [...touched];
    },
  };
}
