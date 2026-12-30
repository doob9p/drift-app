/** Range selection of the sheet card. No DOM here. */

/** A cell as drawn: where it starts and how far a merge reaches. */
export type Placed = { ri: number; ci: number; td: { rowSpan: number; colSpan: number } };
export type Pos = { ri: number; ci: number };
export type Range = { top: number; left: number; bottom: number; right: number };
/** Set when whole rows / columns were picked by their headers. */
export type Whole = "row" | "col" | "all";

/**
 * The rectangle between two cells. A dragged range grows until no merged cell
 * is cut; a header pick stays exactly on its rows / columns, as in Excel.
 */
export function rangeOf<T extends Placed>(grid: T[][], a: Pos, b: Pos, whole?: Whole): Range {
  const box = {
    top: Math.min(a.ri, b.ri),
    left: Math.min(a.ci, b.ci),
    bottom: Math.max(a.ri, b.ri),
    right: Math.max(a.ci, b.ci),
  };
  let grown = !whole;
  while (grown) {
    grown = false;
    for (let y = box.top; y <= box.bottom; y++) {
      for (let x = box.left; x <= box.right; x++) {
        const s = grid[y]![x]!;
        const next = {
          top: Math.min(box.top, s.ri),
          left: Math.min(box.left, s.ci),
          bottom: Math.max(box.bottom, s.ri + s.td.rowSpan - 1),
          right: Math.max(box.right, s.ci + s.td.colSpan - 1),
        };
        if (
          next.top !== box.top ||
          next.left !== box.left ||
          next.bottom !== box.bottom ||
          next.right !== box.right
        ) {
          Object.assign(box, next);
          grown = true;
        }
      }
    }
  }
  return box;
}

/** The range as rows of cells; a position covered by a merge starting elsewhere is null. */
export function cellsIn<T extends Placed>(grid: T[][], range: Range): Array<Array<T | null>> {
  return grid.slice(range.top, range.bottom + 1).map((row, y) =>
    row.slice(range.left, range.right + 1).map((s, x) =>
      s.ri === range.top + y && s.ci === range.left + x ? s : null
    )
  );
}

/**
 * Size of a copied block. Whole columns / rows drop the empty tail, so the
 * blank padding after the data does not reach the clipboard.
 */
export function usedSize(texts: string[][], whole?: Whole): { rows: number; cols: number } {
  let rows = texts.length;
  let cols = texts[0]?.length ?? 0;
  if (whole === "col" || whole === "all") {
    while (rows > 1 && texts[rows - 1]!.every((t) => !t)) rows--;
  }
  if (whole === "row" || whole === "all") {
    while (cols > 1 && texts.every((row) => !row[cols - 1])) cols--;
  }
  return { rows, cols };
}

/** Case-insensitive "contains". Korean names on macOS may be decomposed, so both sides are composed. */
export function textMatches(text: string, query: string): boolean {
  const fold = (s: string) => s.normalize("NFC").toLowerCase();
  return !!query && fold(text).includes(fold(query));
}

/**
 * Index of the match to go to from the active cell. `hits` is in reading order.
 * `dir` 0 = this cell or the next one (typing), 1 = next, -1 = previous; all wrap around.
 */
export function stepMatch(hits: Pos[], at: Pos, dir: -1 | 0 | 1): number {
  if (!hits.length) return -1;
  const order = (p: Pos) => p.ri - at.ri || p.ci - at.ci;
  if (dir < 0) {
    for (let i = hits.length - 1; i >= 0; i--) if (order(hits[i]!) < 0) return i;
    return hits.length - 1;
  }
  const next = hits.findIndex((p) => (dir ? order(p) > 0 : order(p) >= 0));
  return Math.max(0, next);
}
