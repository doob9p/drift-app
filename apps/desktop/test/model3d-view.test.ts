import { describe, expect, it } from "vitest";
import {
  clampSnapshotSize,
  clipPlanes,
  contactSheetCells,
  fitDistance,
  formatVersionTime,
  isClick,
  parseCssColor,
  versionRows,
  viewDirection,
  viewPosition,
  viewUp,
} from "../src/renderer/model3d-view-math";
import type { Model3dVersion } from "../src/shared/model3d-types";

const len = (v: number[]) => Math.hypot(...v);

describe("fitDistance", () => {
  it("fits the sphere in the vertical FOV for wide views", () => {
    const d = fitDistance(1, 40, 2, 1);
    // sphere tangent to the vertical frustum edge
    expect(Math.sin((20 * Math.PI) / 180) * d).toBeCloseTo(1, 6);
  });

  it("backs off further for tall (narrow) views", () => {
    expect(fitDistance(1, 40, 0.5)).toBeGreaterThan(fitDistance(1, 40, 1));
    expect(fitDistance(1, 40, 2)).toBeCloseTo(fitDistance(1, 40, 1), 6);
  });

  it("scales with radius and margin, and guards bad input", () => {
    expect(fitDistance(3, 40, 1)).toBeCloseTo(3 * fitDistance(1, 40, 1), 6);
    expect(fitDistance(1, 40, 1, 1.5)).toBeGreaterThan(fitDistance(1, 40, 1, 1.1));
    expect(Number.isFinite(fitDistance(0, 40, 0))).toBe(true);
    expect(fitDistance(Number.NaN, 40, 1)).toBeCloseTo(fitDistance(1, 40, 1), 6);
  });
});

describe("clipPlanes", () => {
  it("keeps the whole sphere between near and far", () => {
    const d = fitDistance(2, 40, 1);
    const { near, far } = clipPlanes(d, 2);
    expect(near).toBeGreaterThan(0);
    expect(near).toBeLessThan(d - 2);
    expect(far).toBeGreaterThan(d + 2);
  });
});

describe("view directions", () => {
  it("returns unit vectors pointing from the model to the camera", () => {
    expect(viewDirection("front")).toEqual([0, 0, 1]);
    expect(viewDirection("side")).toEqual([1, 0, 0]);
    expect(viewDirection("top")).toEqual([0, 1, 0]);
    const iso = viewDirection("iso");
    expect(len(iso)).toBeCloseTo(1, 9);
    expect(iso[0]).toBeCloseTo(iso[1], 9);
    expect(iso[1]).toBeCloseTo(iso[2], 9);
  });

  it("uses a non-parallel up vector for the top view", () => {
    for (const v of ["front", "side", "top", "iso"] as const) {
      const d = viewDirection(v);
      const u = viewUp(v);
      const cross = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
      expect(len(cross)).toBeGreaterThan(0.5);
    }
    expect(viewUp("top")).toEqual([0, 0, -1]);
  });

  it("places the camera at the fit distance from the center", () => {
    const c: [number, number, number] = [1, 2, 3];
    const p = viewPosition("side", c, 0.5, 40, 1);
    expect(p[1]).toBe(2);
    expect(p[2]).toBe(3);
    expect(p[0] - 1).toBeCloseTo(fitDistance(0.5, 40, 1), 9);
  });
});

describe("contact sheet", () => {
  it("lays out front/side/top/iso in a 2x2 grid", () => {
    const cells = contactSheetCells(1024);
    expect(cells.map((c) => c.view)).toEqual(["front", "side", "top", "iso"]);
    expect(cells.map((c) => [c.x, c.y])).toEqual([
      [0, 0],
      [512, 0],
      [0, 512],
      [512, 512],
    ]);
    expect(cells.every((c) => c.w === 512 && c.h === 512)).toBe(true);
  });

  it("clamps snapshot sizes", () => {
    expect(clampSnapshotSize(undefined)).toBe(512);
    expect(clampSnapshotSize(10)).toBe(64);
    expect(clampSnapshotSize(99999)).toBe(2048);
    expect(clampSnapshotSize(Number.NaN, 1024)).toBe(1024);
  });
});

describe("version labels", () => {
  const now = new Date(2026, 11, 24, 18, 0).getTime();

  it("formats time relative to today", () => {
    expect(formatVersionTime(new Date(2026, 11, 24, 9, 5).getTime(), now)).toBe("09:05");
    expect(formatVersionTime(new Date(2026, 2, 7, 14, 30).getTime(), now)).toBe("3/7 14:30");
    expect(formatVersionTime(new Date(2025, 11, 24, 14, 30).getTime(), now)).toBe("2025/12/24");
  });

  it("lists versions newest first and marks the current one", () => {
    const versions: Model3dVersion[] = [
      { n: 1, at: new Date(2026, 11, 23, 10, 0).getTime(), label: "생성: 보물상자", source: "generate" },
      { n: 3, at: new Date(2026, 11, 24, 11, 0).getTime(), label: "  ", source: "edit" },
      { n: 2, at: new Date(2026, 11, 24, 10, 0).getTime(), label: "녹슨 금속", source: "edit" },
    ];
    expect(versionRows(versions, 2, now)).toEqual([
      { n: 3, label: "v3", time: "11:00", current: false },
      { n: 2, label: "녹슨 금속", time: "10:00", current: true },
      { n: 1, label: "생성: 보물상자", time: "12/23 10:00", current: false },
    ]);
  });
});

describe("parseCssColor", () => {
  it("parses hex and rgb(a) forms", () => {
    expect(parseCssColor("#fff")).toEqual([1, 1, 1, 1]);
    expect(parseCssColor(" #000000 ")).toEqual([0, 0, 0, 1]);
    expect(parseCssColor("#ff000080")![3]).toBeCloseTo(128 / 255, 6);
    expect(parseCssColor("rgb(255, 0, 51)")).toEqual([1, 0, 0.2, 1]);
    expect(parseCssColor("rgba(255, 255, 255, 0.05)")).toEqual([1, 1, 1, 0.05]);
    expect(parseCssColor("rgb(255 0 0 / 50%)")).toEqual([1, 0, 0, 0.5]);
  });

  it("rejects unknown input", () => {
    expect(parseCssColor("")).toBeNull();
    expect(parseCssColor(null)).toBeNull();
    expect(parseCssColor("color-mix(in srgb, red, blue)")).toBeNull();
    expect(parseCssColor("#12")).toBeNull();
  });
});

describe("isClick", () => {
  it("treats tiny moves as clicks and drags as orbit", () => {
    expect(isClick(0, 0)).toBe(true);
    expect(isClick(3, 2)).toBe(true);
    expect(isClick(5, 0)).toBe(false);
  });
});
