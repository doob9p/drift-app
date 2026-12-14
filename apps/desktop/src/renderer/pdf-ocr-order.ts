/** OCR line in page fractions (0–1), origin top-left. */
export type OcrLine = { t: string; x: number; y: number; w: number; h: number };

/**
 * Reading order for OCR lines: group lines into blocks (a column, a table
 * cell, a panel) and keep each block's lines together, top to bottom. Sorting
 * the whole page by height instead interleaves side-by-side columns, so a
 * selection dragged inside one column would also grab the text beside it.
 */
export function orderOcrLines(lines: OcrLine[]): OcrLine[] {
  const n = lines.length;
  const parent = lines.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  for (let i = 0; i < n; i++) {
    const a = lines[i]!;
    for (let j = i + 1; j < n; j++) {
      const b = lines[j]!;
      // Same column: left edges line up (left-aligned text), or the lines
      // mostly overlap. A wide title over two columns matches neither, so it
      // doesn't chain the columns together.
      const overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const aligned = Math.abs(a.x - b.x) < 0.02 && overlap > 0;
      if (!aligned && overlap < 0.6 * Math.max(a.w, b.w)) continue;
      const gap = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
      if (gap > 1.6 * Math.max(a.h, b.h)) continue; // too far apart vertically
      parent[find(j)] = find(i);
    }
  }
  const blocks = new Map<number, OcrLine[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    blocks.set(r, [...(blocks.get(r) ?? []), lines[i]!]);
  }
  const byRow = (a: OcrLine, b: OcrLine): number =>
    Math.abs(a.y - b.y) < 0.006 ? a.x - b.x : a.y - b.y;
  const ordered = [...blocks.values()].map((ls) => {
    ls.sort(byRow);
    return {
      ls,
      x: Math.min(...ls.map((l) => l.x)),
      y: Math.min(...ls.map((l) => l.y)),
    };
  });
  // Blocks top to bottom; blocks starting on the same band go left to right.
  ordered.sort((a, b) => (Math.abs(a.y - b.y) < 0.01 ? a.x - b.x : a.y - b.y));
  return ordered.flatMap((b) => b.ls);
}
