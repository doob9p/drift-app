/**
 * Lane layout for the Git drawer's commit graph.
 *
 * Commits come newest first with children above parents. Each row gets the
 * column of its dot plus the line pieces in its top half (from the row above
 * into the dot, or straight through) and bottom half (from the dot to its
 * parents, or straight through), so rows can be drawn one at a time while
 * scrolling.
 */

export type LaneInput = {
  hash: string;
  parents: string[];
  /** Draw the line from this row down to its parent dashed (uncommitted changes). */
  pending?: boolean;
};

export type Seg = { from: number; to: number; color: string; dashed?: boolean };

export type LaneRow = {
  col: number;
  color: string;
  up: Seg[];
  down: Seg[];
  /** Lanes still running below this row, for rows inserted after it (date headers). */
  through: Seg[];
  width: number;
};

/** Default branch color. Orange is never used: it means Claude elsewhere in Drift. */
export const MAIN_COLOR = "#4f8fca";
export const LANE_COLORS = ["#a78bfa", "#3dbf7a", "#4fb8b0", "#e07aa8", "#9bc45a", "#8b95a1", "#c9a0f0"];

type Lane = { hash: string; color: number; dashed: boolean };

/** Hashes on the first-parent line of `tip`, which is drawn in MAIN_COLOR. */
export function firstParentLine(commits: LaneInput[], tip: string | null): Set<string> {
  const line = new Set<string>();
  if (!tip) return line;
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  let cur: string | undefined = tip;
  while (cur && !line.has(cur)) {
    line.add(cur);
    cur = byHash.get(cur)?.parents[0];
  }
  return line;
}

export function layoutLanes(commits: LaneInput[], mainLine: Set<string> = new Set()): LaneRow[] {
  const lanes: Array<Lane | null> = [];
  let nextColor = 0;
  const colorOf = (l: Lane) => (mainLine.has(l.hash) ? MAIN_COLOR : LANE_COLORS[l.color % LANE_COLORS.length]);
  const free = (skip = -1) => {
    const i = lanes.findIndex((l, j) => l === null && j !== skip);
    return i < 0 ? lanes.length : i;
  };

  const rows: LaneRow[] = [];
  for (const c of commits) {
    const before = lanes.slice();
    let col = lanes.findIndex((l) => l?.hash === c.hash);
    if (col < 0) {
      col = free();
      lanes[col] = { hash: c.hash, color: nextColor++, dashed: false };
    }
    const own = lanes[col]!;
    // An uncommitted-changes row takes the color of the commit it sits on.
    const colorKey = c.pending && c.parents[0] ? c.parents[0] : c.hash;
    const color = mainLine.has(colorKey) ? MAIN_COLOR : LANE_COLORS[own.color % LANE_COLORS.length];

    const up: Seg[] = [];
    before.forEach((l, j) => {
      if (!l) return;
      up.push({ from: j, to: l.hash === c.hash ? col : j, color: colorOf(l), ...(l.dashed ? { dashed: true } : {}) });
    });
    // Other children's lanes end at this commit.
    lanes.forEach((l, j) => {
      if (j !== col && l?.hash === c.hash) lanes[j] = null;
    });

    const merges: number[] = [];
    if (c.parents.length === 0) {
      lanes[col] = null;
    } else {
      lanes[col] = { hash: c.parents[0], color: own.color, dashed: !!c.pending };
      for (const p of c.parents.slice(1)) {
        let k = lanes.findIndex((l) => l?.hash === p);
        if (k < 0) {
          k = free(col);
          lanes[k] = { hash: p, color: nextColor++, dashed: false };
        }
        merges.push(k);
      }
    }

    const down: Seg[] = [];
    lanes.forEach((l, k) => {
      if (!l) return;
      const seg = { color: colorOf(l), ...(l.dashed ? { dashed: true } : {}) };
      if (k === col) down.push({ from: col, to: col, ...seg });
      else if (before[k] && before[k]!.hash !== c.hash) down.push({ from: k, to: k, ...seg });
    });
    for (const k of merges) down.push({ from: col, to: k, color: colorOf(lanes[k]!) });

    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    const through: Seg[] = [];
    lanes.forEach((l, k) => {
      if (l) through.push({ from: k, to: k, color: colorOf(l), ...(l.dashed ? { dashed: true } : {}) });
    });
    rows.push({ col, color, up, down, through, width: Math.max(before.length, lanes.length, col + 1) });
  }
  return rows;
}

export type DateGroup = "today" | "yesterday" | "week" | "lastWeek" | "month";

/** Bucket a commit time relative to `now` (local time; weeks start Monday). */
export function dateGroup(at: number, now: number): { group: DateGroup; key: string } {
  const d = new Date(at);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const day = 86_400_000;
  const today = start.getTime();
  if (at >= today) return { group: "today", key: "today" };
  if (at >= today - day) return { group: "yesterday", key: "yesterday" };
  const weekStart = today - ((start.getDay() + 6) % 7) * day;
  if (at >= weekStart) return { group: "week", key: "week" };
  if (at >= weekStart - 7 * day) return { group: "lastWeek", key: "lastWeek" };
  return { group: "month", key: `${d.getFullYear()}-${d.getMonth()}` };
}

export type FoldInfo = { count: number; expanded: boolean };

/**
 * Hide commits of branches that were already merged: keep only the
 * first-parent lines of `tips`, and fold each merge's side history into a
 * count on the merge commit. Merges in `expanded` show their side history.
 * Parents pointing at hidden commits are dropped, so no lane dangles.
 */
export function foldMerged<T extends { hash: string; parents: string[] }>(
  commits: T[],
  tips: Iterable<string>,
  expanded: Set<string> = new Set()
): { commits: T[]; folds: Map<string, FoldInfo> } {
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  const keep = new Set<string>();
  for (const tip of tips) {
    let cur: string | undefined = tip;
    while (cur && byHash.has(cur) && !keep.has(cur)) {
      keep.add(cur);
      cur = byHash.get(cur)!.parents[0];
    }
  }
  const claimed = new Set<string>();
  const folds = new Map<string, FoldInfo>();
  // Newest first, so a merge is seen before the side commits it brings in.
  for (const c of commits) {
    if (!keep.has(c.hash) || c.parents.length < 2) continue;
    const side: string[] = [];
    const queue = c.parents.slice(1);
    const seen = new Set<string>();
    while (queue.length) {
      const h = queue.shift()!;
      if (seen.has(h) || keep.has(h) || !byHash.has(h)) continue;
      seen.add(h);
      if (!claimed.has(h)) side.push(h);
      queue.push(...byHash.get(h)!.parents);
    }
    if (!side.length) continue;
    side.forEach((h) => claimed.add(h));
    const open = expanded.has(c.hash);
    if (open) side.forEach((h) => keep.add(h));
    folds.set(c.hash, { count: side.length, expanded: open });
  }
  const out: T[] = [];
  for (const c of commits) {
    if (!keep.has(c.hash)) continue;
    const parents = c.parents.filter((p, i) => keep.has(p) || (i === 0 && !byHash.has(p)));
    out.push(parents.length === c.parents.length ? c : { ...c, parents });
  }
  return { commits: out, folds };
}
