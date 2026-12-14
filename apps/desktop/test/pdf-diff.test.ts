import { describe, expect, it } from "vitest";
import { diffBoxes } from "../src/renderer/pdf-diff";

/** White w×h page; `paint` marks pixels with the given RGB. */
function page(w: number, h: number, paint?: { x: number; y: number; w: number; h: number; rgb: [number, number, number] }) {
  const rgb = new Uint8ClampedArray(w * h * 3).fill(255);
  if (paint) {
    for (let y = paint.y; y < paint.y + paint.h; y++) {
      for (let x = paint.x; x < paint.x + paint.w; x++) {
        rgb.set(paint.rgb, (y * w + x) * 3);
      }
    }
  }
  return { w, h, rgb, sig: new Float32Array(1) };
}

describe("diffBoxes", () => {
  it("finds nothing on identical pages", () => {
    expect(diffBoxes(page(200, 300), page(200, 300))).toEqual([]);
  });

  it("boxes a changed area in page fractions", () => {
    const boxes = diffBoxes(page(200, 300), page(200, 300, { x: 40, y: 100, w: 60, h: 20, rgb: [0, 0, 0] }));
    expect(boxes).toHaveLength(1);
    const b = boxes[0]!;
    expect(b.x).toBeLessThanOrEqual(40 / 200);
    expect(b.x + b.w).toBeGreaterThanOrEqual(100 / 200);
    expect(b.y).toBeLessThanOrEqual(100 / 300);
    expect(b.y + b.h).toBeGreaterThanOrEqual(120 / 300);
  });

  it("catches a colour change with the same brightness", () => {
    // Blue vs green of similar luminance: a gray-only diff would miss it.
    const a = page(200, 200, { x: 20, y: 20, w: 50, h: 50, rgb: [60, 120, 230] });
    const b = page(200, 200, { x: 20, y: 20, w: 50, h: 50, rgb: [30, 160, 60] });
    expect(diffBoxes(a, b)).toHaveLength(1);
  });

  it("keeps separate edits as separate boxes", () => {
    const a = page(300, 400);
    const b = page(300, 400, { x: 20, y: 20, w: 40, h: 16, rgb: [0, 0, 0] });
    for (let y = 300; y < 316; y++) for (let x = 200; x < 260; x++) b.rgb.set([0, 0, 0], (y * 300 + x) * 3);
    expect(diffBoxes(a, b)).toHaveLength(2);
  });
});
