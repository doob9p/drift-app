import { describe, expect, it } from "vitest";
import { orderOcrLines, type OcrLine } from "../src/renderer/pdf-ocr-order";

const line = (t: string, x: number, y: number, w = 0.3, h = 0.02): OcrLine => ({ t, x, y, w, h });

describe("orderOcrLines", () => {
  it("keeps side-by-side columns apart", () => {
    // Left screen area and right description column, rows interleaved by height.
    const lines = [
      line("L1", 0.05, 0.2), line("R1", 0.7, 0.2, 0.25),
      line("L2", 0.05, 0.23), line("R2", 0.7, 0.23, 0.2),
      line("L3", 0.05, 0.26), line("R3", 0.7, 0.26, 0.22),
    ];
    const order = orderOcrLines(lines).map((l) => l.t);
    expect(order).toEqual(["L1", "L2", "L3", "R1", "R2", "R3"]);
  });

  it("a wide title doesn't merge the columns under it", () => {
    const lines = [
      line("Title", 0.05, 0.1, 0.9),
      line("L1", 0.05, 0.13), line("R1", 0.7, 0.13, 0.25),
      line("L2", 0.05, 0.16), line("R2", 0.7, 0.16, 0.25),
    ];
    const order = orderOcrLines(lines).map((l) => l.t);
    expect(order.indexOf("L2")).toBe(order.indexOf("L1") + 1);
    expect(order.indexOf("R2")).toBe(order.indexOf("R1") + 1);
  });
});
