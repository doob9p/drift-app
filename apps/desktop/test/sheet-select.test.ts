import { describe, expect, it } from "vitest";
import { cellsIn, rangeOf, stepMatch, textMatches, usedSize, type Placed } from "../src/renderer/sheet-select";

/** 3×3 grid with A1:B1 merged. */
function grid(): Placed[][] {
  const g = [0, 1, 2].map((ri) => [0, 1, 2].map((ci): Placed => ({ ri, ci, td: { rowSpan: 1, colSpan: 1 } })));
  g[0]![0]!.td.colSpan = 2;
  g[0]![1] = g[0]![0]!;
  return g;
}

describe("sheet selection", () => {
  it("grows a dragged range over a merged cell", () => {
    expect(rangeOf(grid(), { ri: 1, ci: 1 }, { ri: 0, ci: 1 })).toEqual({ top: 0, left: 0, bottom: 1, right: 1 });
  });

  it("keeps a header pick on its own column", () => {
    const g = grid();
    const range = rangeOf(g, { ri: 0, ci: 1 }, { ri: 2, ci: 1 }, "col");
    expect(range).toEqual({ top: 0, left: 1, bottom: 2, right: 1 });
    // The merge starts in column A, so it is not part of column B.
    expect(cellsIn(g, range).map((row) => row[0])).toEqual([null, g[1]![1], g[2]![1]]);
  });

  it("drops the blank tail of whole columns and rows only", () => {
    const texts = [["a", ""], ["", ""]];
    expect(usedSize(texts)).toEqual({ rows: 2, cols: 2 });
    expect(usedSize(texts, "col")).toEqual({ rows: 1, cols: 2 });
    expect(usedSize(texts, "row")).toEqual({ rows: 2, cols: 1 });
    expect(usedSize(texts, "all")).toEqual({ rows: 1, cols: 1 });
  });
});

describe("sheet find", () => {
  it("matches without regard to case or Korean composition", () => {
    expect(textMatches("Total Sales", "sales")).toBe(true);
    expect(textMatches("매출".normalize("NFD"), "매출")).toBe(true);
    expect(textMatches("abc", "")).toBe(false);
  });

  it("steps through matches from the active cell and wraps", () => {
    const hits = [{ ri: 0, ci: 1 }, { ri: 2, ci: 0 }, { ri: 2, ci: 3 }];
    expect(stepMatch(hits, { ri: 2, ci: 0 }, 0)).toBe(1);
    expect(stepMatch(hits, { ri: 2, ci: 0 }, 1)).toBe(2);
    expect(stepMatch(hits, { ri: 2, ci: 0 }, -1)).toBe(0);
    expect(stepMatch(hits, { ri: 2, ci: 3 }, 1)).toBe(0);
    expect(stepMatch(hits, { ri: 0, ci: 0 }, -1)).toBe(2);
    expect(stepMatch([], { ri: 0, ci: 0 }, 1)).toBe(-1);
  });
});
