/**
 * Pure helpers for the 3D card viewer (model3d-view.ts). No DOM, no three.js,
 * so they run in plain Vitest.
 */
import type { Model3dVersion } from "../shared/model3d-types";

export type Vec3 = [number, number, number];
export type Model3dSnapshotView = "front" | "side" | "top" | "iso";

/**
 * Camera distance from the center of a bounding sphere so the whole sphere
 * fits in a perspective view (both the vertical and horizontal FOV), with
 * `margin` (>1) of breathing room.
 */
export function fitDistance(radius: number, fovDeg: number, aspect: number, margin = 1.15): number {
  const r = Number.isFinite(radius) && radius > 0 ? radius : 1;
  const vHalf = (Math.max(1, Math.min(179, fovDeg)) * Math.PI) / 360;
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const hHalf = Math.atan(Math.tan(vHalf) * a);
  const half = Math.min(vHalf, hHalf);
  return (r * margin) / Math.sin(half);
}

/** Near/far planes for a camera `distance` away from a model of `radius`. */
export function clipPlanes(distance: number, radius: number): { near: number; far: number } {
  const r = radius > 0 ? radius : 1;
  return { near: Math.max(distance - r * 4, r / 1000, 1e-4), far: distance + r * 20 };
}

const SQ3 = 1 / Math.sqrt(3);

/** Unit vector from the model center toward the camera for each fixed view. */
export function viewDirection(view: Model3dSnapshotView): Vec3 {
  switch (view) {
    case "front":
      return [0, 0, 1];
    case "side":
      return [1, 0, 0];
    case "top":
      return [0, 1, 0];
    case "iso":
      return [SQ3, SQ3, SQ3];
  }
}

/** Camera up vector per view (top looks straight down, so "up" is -Z: front edge at the bottom). */
export function viewUp(view: Model3dSnapshotView): Vec3 {
  return view === "top" ? [0, 0, -1] : [0, 1, 0];
}

/** Camera position for a fixed view of a sphere (center, radius). */
export function viewPosition(
  view: Model3dSnapshotView,
  center: Vec3,
  radius: number,
  fovDeg: number,
  aspect: number
): Vec3 {
  const d = fitDistance(radius, fovDeg, aspect);
  const dir = viewDirection(view);
  return [center[0] + dir[0] * d, center[1] + dir[1] * d, center[2] + dir[2] * d];
}

/** Views in a 2x2 contact sheet, row-major. */
export const CONTACT_SHEET_VIEWS: readonly Model3dSnapshotView[] = ["front", "side", "top", "iso"];

/** Cell rects (px) of a square contact sheet of `size` px. */
export function contactSheetCells(size: number): { view: Model3dSnapshotView; x: number; y: number; w: number; h: number }[] {
  const s = Math.max(2, Math.round(size));
  const cell = Math.floor(s / 2);
  return CONTACT_SHEET_VIEWS.map((view, i) => ({
    view,
    x: (i % 2) * cell,
    y: Math.floor(i / 2) * cell,
    w: cell,
    h: cell,
  }));
}

/** Clamp a requested snapshot size (px) to something a GPU canvas can hold. */
export function clampSnapshotSize(size: number | undefined, fallback = 512): number {
  const n = typeof size === "number" && Number.isFinite(size) ? Math.round(size) : fallback;
  return Math.max(64, Math.min(2048, n));
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** "14:03" today, "12/24 14:03" this year, "2025/12/24" before. Local time. */
export function formatVersionTime(at: number, now: number = Date.now()): string {
  const d = new Date(at);
  const n = new Date(now);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (d.getFullYear() !== n.getFullYear()) return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
  if (d.getMonth() === n.getMonth() && d.getDate() === n.getDate()) return hm;
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

export type VersionRow = { n: number; label: string; time: string; current: boolean };

/** Version menu rows, newest first. Empty labels fall back to `v<n>`. */
export function versionRows(versions: readonly Model3dVersion[], current: number, now: number = Date.now()): VersionRow[] {
  return [...versions]
    .sort((a, b) => b.n - a.n)
    .map((v) => ({
      n: v.n,
      label: v.label.trim() || `v${v.n}`,
      time: formatVersionTime(v.at, now),
      current: v.n === current,
    }));
}

/** Parse a computed CSS color ("#rgb", "#rrggbb", "#rrggbbaa", "rgb()", "rgba()") into 0–1 RGBA. */
export function parseCssColor(input: string | null | undefined): [number, number, number, number] | null {
  const s = (input ?? "").trim().toLowerCase();
  if (!s) return null;
  const hex = /^#([0-9a-f]{3,8})$/.exec(s);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    const v = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
    return [v(0), v(2), v(4), h.length === 8 ? v(6) : 1];
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(s);
  if (fn) {
    const parts = fn[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const ch = (p: string) => (p.endsWith("%") ? parseFloat(p) / 100 : parseFloat(p) / 255);
    const rgb = parts.slice(0, 3).map(ch);
    const a = parts[3] === undefined ? 1 : parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
    const all = [...rgb, a];
    if (all.some((x) => !Number.isFinite(x))) return null;
    return all.map((x) => Math.min(1, Math.max(0, x))) as [number, number, number, number];
  }
  return null;
}

/** True when a pointer press/release pair is a click (not an orbit drag). */
export function isClick(dx: number, dy: number, tolerancePx = 4): boolean {
  return dx * dx + dy * dy <= tolerancePx * tolerancePx;
}
