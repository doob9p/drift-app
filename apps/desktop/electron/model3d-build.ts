/**
 * model3d_build: turns a JSON parts description (`Model3dBuildSpec`) written by
 * Claude into a GLB, in the main process, with no AI service.
 *
 * three.js is used only to generate geometry (no DOM / WebGL / GLTFExporter —
 * GLTFExporter needs FileReader and does not run in Node). Each instance's
 * triangles are baked in model space and copied into a glTF-Transform
 * `Document`, which NodeIO writes as GLB.
 *
 * Instance naming (node and mesh names):
 *  - repeat: copy 1 keeps `name`, copies 2..count are `name_2`, `name_3`, …
 *  - mirror: mirrored copies get `_m` + the mirrored axes, e.g. `name_mx`,
 *    `name_mz`, `name_mxz` (axes always in x, y, z order).
 *  - both: repeat first, then each repeat copy is mirrored: `name_2_mx`.
 *  - `group`: an empty parent node named after the group (identity transform);
 *    its parts are its children. All node transforms are identity: geometry
 *    is baked, so bounds and mirroring need no node math.
 * Expanded names must be unique across the whole spec (checked in parse).
 */
import { Document, NodeIO, type Material, type Node as GltfNode } from "@gltf-transform/core";
import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  ExtrudeGeometry,
  Float32BufferAttribute,
  LatheGeometry,
  Matrix4,
  Path,
  Quaternion,
  Shape,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import {
  MODEL3D_BUILD_LIMITS,
  type Model3dBuildMaterial,
  type Model3dBuildPart,
  type Model3dBuildShape,
  type Model3dBuildSpec,
} from "../src/shared/model3d-types";

const L = MODEL3D_BUILD_LIMITS;
const MAX_ERRORS = 20;
const SHAPES = ["box", "cylinder", "cone", "sphere", "torus", "capsule", "lathe", "extrude", "tube"] as const;
type ShapeName = (typeof SHAPES)[number];
const MIRRORS = ["x", "y", "z", "xz", "xy", "yz", "xyz"] as const;
const DEG = Math.PI / 180;

const COMMON_KEYS = ["shape", "name", "material", "pos", "rot", "scale", "mirror", "repeat", "group"];
const SHAPE_KEYS: Record<ShapeName, string[]> = {
  box: ["size", "radius"],
  cylinder: ["radius", "radiusTop", "radiusBottom", "height", "segments", "arc", "open"],
  cone: ["radius", "height", "segments"],
  sphere: ["radius", "segments", "hemisphere"],
  torus: ["radius", "tube", "arc", "segments"],
  capsule: ["radius", "length", "segments"],
  lathe: ["points", "segments", "arc"],
  extrude: ["outline", "holes", "depth", "bevel"],
  tube: ["path", "radius", "closed", "segments"],
};
const MATERIAL_KEYS = ["color", "metallic", "roughness", "emissive", "emissiveStrength", "opacity"];
const SPEC_KEYS = ["title", "materials", "parts"];

// ── colors ───────────────────────────────────────────────────────────────────

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** "#rrggbb" (or "#rgb", sRGB) → linear [r,g,b]; linear arrays are clamped to 0-1. Invalid → null. */
export function toLinearColor(c: unknown): [number, number, number] | null {
  if (typeof c === "string") {
    let hex = c.trim();
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(hex);
    if (short) hex = `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    if (!m) return null;
    return [m[1], m[2], m[3]].map((h) => srgbToLinear(parseInt(h, 16) / 255)) as [number, number, number];
  }
  if (Array.isArray(c) && c.length === 3 && c.every((v) => typeof v === "number" && Number.isFinite(v))) {
    return [clamp01(c[0]), clamp01(c[1]), clamp01(c[2])];
  }
  return null;
}

// ── validation ───────────────────────────────────────────────────────────────

class Errs {
  list: string[] = [];
  warnings: string[] = [];
  add(path: string, msg: string) {
    this.list.push(`${path}: ${msg}`);
  }
  get full() {
    return this.list.length > MAX_ERRORS * 4; // stop walking huge garbage early
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function warnUnknown(e: Errs, path: string, o: Record<string, unknown>, allowed: string[]) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) e.warnings.push(`${path}.${k}: 알 수 없는 필드라 무시함`);
}

type NumRule = { min?: number; minExclusive?: boolean; max?: number; int?: boolean };

/** Validates an optional/required number; returns it, or undefined (error already recorded when invalid). */
function num(e: Errs, path: string, v: unknown, required: boolean, rule: NumRule): number | undefined {
  if (v === undefined) {
    if (required) e.add(path, "필수 숫자 값이 없음");
    return undefined;
  }
  if (!isNum(v)) {
    e.add(path, "유한한 숫자가 필요");
    return undefined;
  }
  if (rule.int && !Number.isInteger(v)) {
    e.add(path, "정수가 필요");
    return undefined;
  }
  if (rule.min !== undefined && (rule.minExclusive ? v <= rule.min : v < rule.min)) {
    e.add(path, rule.minExclusive ? `${rule.min}보다 커야 함 (받은 값 ${v})` : `${rule.min} 이상이어야 함 (받은 값 ${v})`);
    return undefined;
  }
  if (rule.max !== undefined && v > rule.max) {
    e.add(path, `${rule.max} 이하여야 함 (받은 값 ${v}, 한계 초과)`);
    return undefined;
  }
  return v;
}

const POS_LEN: NumRule = { min: 0, minExclusive: true, max: L.maxSize };
const NONNEG_LEN: NumRule = { min: 0, max: L.maxSize };
const SEGMENTS: NumRule = { min: 3, int: true, max: L.maxSegments };
const ARC: NumRule = { min: 0, minExclusive: true, max: 360 };

function vec3(e: Errs, path: string, v: unknown, kind: "any" | "positive"): [number, number, number] | undefined {
  const ok =
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => isNum(n) && (kind === "any" ? Math.abs(n) <= L.maxSize : n > 0 && n <= L.maxSize));
  if (!ok) {
    const what = kind === "positive" ? "3개의 양수가 필요" : "3개의 유한한 숫자가 필요";
    e.add(path, `${what} (각 값의 절대값 ≤ ${L.maxSize})`);
    return undefined;
  }
  return [v[0], v[1], v[2]] as [number, number, number];
}

function bool(e: Errs, path: string, v: unknown): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") {
    e.add(path, "true/false가 필요");
    return undefined;
  }
  return v;
}

function points2(e: Errs, path: string, v: unknown, minCount: number, nonNegX: boolean): [number, number][] | undefined {
  if (!Array.isArray(v) || v.length < minCount) {
    e.add(path, `[x, y] 점이 ${minCount}개 이상 필요`);
    return undefined;
  }
  if (v.length > L.maxPoints) {
    e.add(path, `점은 최대 ${L.maxPoints}개 (받은 ${v.length}개, 한계 초과)`);
    return undefined;
  }
  const out: [number, number][] = [];
  for (let i = 0; i < v.length; i++) {
    const p = v[i];
    if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => isNum(n) && Math.abs(n) <= L.maxSize)) {
      e.add(`${path}[${i}]`, "[x, y] 두 개의 유한한 숫자가 필요");
      return undefined;
    }
    if (nonNegX && p[0] < 0) {
      e.add(`${path}[${i}]`, `반지름(첫 값)은 0 이상이어야 함 (받은 값 ${p[0]})`);
      return undefined;
    }
    out.push([p[0], p[1]]);
  }
  return out;
}

function parseMaterial(e: Errs, path: string, v: unknown): Model3dBuildMaterial | undefined {
  if (!isObj(v)) {
    e.add(path, "객체가 필요 ({ color, metallic?, roughness?, ... })");
    return undefined;
  }
  warnUnknown(e, path, v, MATERIAL_KEYS);
  const color = toLinearColor(v.color);
  if (!color) e.add(`${path}.color`, '"#rrggbb" 또는 [r,g,b](0-1) 색이 필요');
  let emissive: [number, number, number] | undefined;
  if (v.emissive !== undefined) {
    emissive = toLinearColor(v.emissive) ?? undefined;
    if (!emissive) e.add(`${path}.emissive`, '"#rrggbb" 또는 [r,g,b](0-1) 색이 필요');
  }
  const metallic = num(e, `${path}.metallic`, v.metallic, false, { min: 0, max: 1 });
  const roughness = num(e, `${path}.roughness`, v.roughness, false, { min: 0, max: 1 });
  const opacity = num(e, `${path}.opacity`, v.opacity, false, { min: 0, max: 1 });
  const emissiveStrength = num(e, `${path}.emissiveStrength`, v.emissiveStrength, false, { min: 0, max: 1000 });
  if (!color) return undefined;
  // Colors are normalized to linear arrays so buildGlb never re-parses hex.
  const m: Model3dBuildMaterial = { color };
  if (metallic !== undefined) m.metallic = metallic;
  if (roughness !== undefined) m.roughness = roughness;
  if (opacity !== undefined) m.opacity = opacity;
  if (emissive) m.emissive = emissive;
  if (emissiveStrength !== undefined) m.emissiveStrength = emissiveStrength;
  return m;
}

function parseShape(e: Errs, p: string, o: Record<string, unknown>, shape: ShapeName): Model3dBuildShape | undefined {
  const before = e.list.length;
  const seg = () => num(e, `${p}.segments`, o.segments, false, SEGMENTS);
  const arc = () => num(e, `${p}.arc`, o.arc, false, ARC);
  let s: Model3dBuildShape | undefined;
  switch (shape) {
    case "box": {
      const size = vec3(e, `${p}.size`, o.size, "positive");
      const radius = num(e, `${p}.radius`, o.radius, false, NONNEG_LEN);
      if (size) s = { shape, size, ...(radius ? { radius } : {}) };
      break;
    }
    case "cylinder": {
      const radius = num(e, `${p}.radius`, o.radius, false, NONNEG_LEN);
      const radiusTop = num(e, `${p}.radiusTop`, o.radiusTop, false, NONNEG_LEN);
      const radiusBottom = num(e, `${p}.radiusBottom`, o.radiusBottom, false, NONNEG_LEN);
      const height = num(e, `${p}.height`, o.height, true, POS_LEN);
      const segments = seg();
      const a = arc();
      const open = bool(e, `${p}.open`, o.open);
      const rt = radiusTop ?? radius;
      const rb = radiusBottom ?? radius;
      if (o.radius === undefined && (o.radiusTop === undefined || o.radiusBottom === undefined)) {
        e.add(`${p}.radius`, "radius, 또는 radiusTop과 radiusBottom 둘 다 필요");
      } else if (rt !== undefined && rb !== undefined && rt === 0 && rb === 0) {
        e.add(`${p}.radius`, "위/아래 반지름 중 하나는 0보다 커야 함");
      }
      if (e.list.length === before && rt !== undefined && rb !== undefined && height !== undefined) {
        s = { shape, radiusTop: rt, radiusBottom: rb, height };
        if (segments !== undefined) s.segments = segments;
        if (a !== undefined) s.arc = a;
        if (open !== undefined) s.open = open;
      }
      break;
    }
    case "cone": {
      const radius = num(e, `${p}.radius`, o.radius, true, POS_LEN);
      const height = num(e, `${p}.height`, o.height, true, POS_LEN);
      const segments = seg();
      if (radius !== undefined && height !== undefined) s = { shape, radius, height, ...(segments ? { segments } : {}) };
      break;
    }
    case "sphere": {
      const radius = num(e, `${p}.radius`, o.radius, true, POS_LEN);
      const segments = seg();
      const hemisphere = bool(e, `${p}.hemisphere`, o.hemisphere);
      if (radius !== undefined) s = { shape, radius, ...(segments ? { segments } : {}), ...(hemisphere ? { hemisphere } : {}) };
      break;
    }
    case "torus": {
      const radius = num(e, `${p}.radius`, o.radius, true, POS_LEN);
      const tube = num(e, `${p}.tube`, o.tube, true, POS_LEN);
      const a = arc();
      const segments = seg();
      if (radius !== undefined && tube !== undefined)
        s = { shape, radius, tube, ...(a !== undefined ? { arc: a } : {}), ...(segments ? { segments } : {}) };
      break;
    }
    case "capsule": {
      const radius = num(e, `${p}.radius`, o.radius, true, POS_LEN);
      const length = num(e, `${p}.length`, o.length, true, NONNEG_LEN);
      const segments = seg();
      if (radius !== undefined && length !== undefined) s = { shape, radius, length, ...(segments ? { segments } : {}) };
      break;
    }
    case "lathe": {
      const points = points2(e, `${p}.points`, o.points, 2, true);
      const segments = seg();
      const a = arc();
      if (points) s = { shape, points, ...(segments ? { segments } : {}), ...(a !== undefined ? { arc: a } : {}) };
      break;
    }
    case "extrude": {
      const outline = points2(e, `${p}.outline`, o.outline, 3, false);
      let holes: [number, number][][] | undefined;
      if (o.holes !== undefined) {
        if (!Array.isArray(o.holes)) e.add(`${p}.holes`, "외곽선 배열의 배열이 필요");
        else {
          holes = [];
          for (let i = 0; i < o.holes.length; i++) {
            const h = points2(e, `${p}.holes[${i}]`, o.holes[i], 3, false);
            if (h) holes.push(h);
          }
          const total = (outline?.length ?? 0) + holes.reduce((n, h) => n + h.length, 0);
          if (total > L.maxPoints) e.add(`${p}.holes`, `outline+holes 점은 합쳐서 최대 ${L.maxPoints}개 (받은 ${total}개, 한계 초과)`);
        }
      }
      const depth = num(e, `${p}.depth`, o.depth, true, POS_LEN);
      const bevel = num(e, `${p}.bevel`, o.bevel, false, NONNEG_LEN);
      if (e.list.length === before && outline && depth !== undefined) {
        s = { shape, outline, depth };
        if (holes && holes.length) s.holes = holes;
        if (bevel) s.bevel = bevel;
      }
      break;
    }
    case "tube": {
      let path: [number, number, number][] | undefined;
      if (!Array.isArray(o.path) || o.path.length < 2) e.add(`${p}.path`, "[x, y, z] 점이 2개 이상 필요");
      else if (o.path.length > L.maxPoints) e.add(`${p}.path`, `점은 최대 ${L.maxPoints}개 (받은 ${o.path.length}개, 한계 초과)`);
      else {
        path = [];
        for (let i = 0; i < o.path.length; i++) {
          const v = vec3(e, `${p}.path[${i}]`, o.path[i], "any");
          if (!v) {
            path = undefined;
            break;
          }
          path.push(v);
        }
      }
      const radius = num(e, `${p}.radius`, o.radius, true, POS_LEN);
      const closed = bool(e, `${p}.closed`, o.closed);
      const segments = seg();
      if (path && radius !== undefined)
        s = { shape, path, radius, ...(closed ? { closed } : {}), ...(segments ? { segments } : {}) };
      break;
    }
  }
  return e.list.length === before ? s : undefined;
}

const MIRROR_COPIES: Record<string, number> = { x: 2, y: 2, z: 2, xz: 4, xy: 4, yz: 4, xyz: 8 };

/** Mirror combinations for a mirror spec, original first: "xz" → ["", "x", "z", "xz"]. */
function mirrorCombos(mirror: string | undefined): string[] {
  if (!mirror) return [""];
  const axes = mirror.split("");
  const out: string[] = [];
  for (let mask = 0; mask < 1 << axes.length; mask++) out.push(axes.filter((_, i) => mask & (1 << i)).join(""));
  return out;
}

type Instance = { name: string; offset: [number, number, number]; mirror: string };

/** Expanded instances of a part, in the order documented at the top of this file. */
function expandPart(part: Model3dBuildPart): Instance[] {
  const count = part.repeat?.count ?? 1;
  const step = part.repeat?.step ?? [0, 0, 0];
  const out: Instance[] = [];
  for (let i = 0; i < count; i++) {
    const base = i === 0 ? part.name : `${part.name}_${i + 1}`;
    for (const m of mirrorCombos(part.mirror)) {
      out.push({ name: m ? `${base}_m${m}` : base, offset: [step[0] * i, step[1] * i, step[2] * i], mirror: m });
    }
  }
  return out;
}

function finish(e: Errs): { errors: string[] } {
  const list = e.list;
  if (list.length <= MAX_ERRORS) return { errors: list };
  return { errors: [...list.slice(0, MAX_ERRORS - 1), `… 그 외 에러 ${list.length - (MAX_ERRORS - 1)}개 (위 에러를 고친 뒤 다시 확인)`] };
}

/**
 * Validates untrusted MCP input. On success returns a normalized spec (colors as
 * linear arrays, cylinder radii resolved to radiusTop/radiusBottom, unknown
 * fields dropped) plus warnings for ignored fields; on failure up to 20
 * human-readable errors with paths, e.g. "parts[3].size: 3개의 양수가 필요".
 */
export function parseBuildSpec(raw: unknown): { spec: Model3dBuildSpec; warnings: string[] } | { errors: string[] } {
  const e = new Errs();
  if (!isObj(raw)) return { errors: ["spec: { materials, parts } 객체가 필요"] };
  warnUnknown(e, "spec", raw, SPEC_KEYS);

  let title: string | undefined;
  if (raw.title !== undefined) {
    if (typeof raw.title !== "string") e.add("title", "문자열이 필요");
    else if (raw.title.trim()) title = raw.title.trim().slice(0, 200);
  }

  const materials: Record<string, Model3dBuildMaterial> = {};
  if (!isObj(raw.materials) || Object.keys(raw.materials).length === 0) {
    e.add("materials", '이름 → 머티리얼 객체가 1개 이상 필요 (예: { "wood": { "color": "#8b5a2b" } })');
  } else {
    for (const [k, v] of Object.entries(raw.materials)) {
      if (!k.trim()) {
        e.add("materials", "빈 머티리얼 이름은 쓸 수 없음");
        continue;
      }
      const m = parseMaterial(e, `materials.${k}`, v);
      if (m) materials[k] = m;
    }
  }
  const materialNames = isObj(raw.materials) ? Object.keys(raw.materials) : [];

  const parts: Model3dBuildPart[] = [];
  if (!Array.isArray(raw.parts) || raw.parts.length === 0) {
    e.add("parts", "부품 배열이 1개 이상 필요");
  } else if (raw.parts.length > L.maxParts) {
    e.add("parts", `부품은 최대 ${L.maxParts}개 (받은 ${raw.parts.length}개, 한계 초과)`);
  } else {
    const names = new Map<string, number>();
    for (let i = 0; i < raw.parts.length && !e.full; i++) {
      const p = `parts[${i}]`;
      const o = raw.parts[i];
      if (!isObj(o)) {
        e.add(p, "부품 객체가 필요");
        continue;
      }
      const before = e.list.length;
      const label = typeof o.name === "string" && o.name ? `${p}(${o.name})` : p;

      let name: string | undefined;
      if (typeof o.name !== "string" || !o.name.trim()) e.add(`${p}.name`, "비어 있지 않은 문자열이 필요");
      else if (names.has(o.name)) e.add(`${p}.name`, `이름 "${o.name}"이 parts[${names.get(o.name)}]와 중복`);
      else {
        name = o.name;
        names.set(o.name, i);
      }

      if (typeof o.material !== "string" || !materialNames.includes(o.material)) {
        e.add(`${label}.material`, `없는 머티리얼 ${JSON.stringify(o.material)} (사용 가능: ${materialNames.join(", ") || "없음"})`);
      }

      let shape: ShapeName | undefined;
      if (typeof o.shape !== "string" || !(SHAPES as readonly string[]).includes(o.shape)) {
        e.add(`${label}.shape`, `알 수 없는 shape ${JSON.stringify(o.shape)} (가능: ${SHAPES.join(", ")})`);
      } else {
        shape = o.shape as ShapeName;
        warnUnknown(e, label, o, [...COMMON_KEYS, ...SHAPE_KEYS[shape]]);
      }
      const geom = shape ? parseShape(e, label, o, shape) : undefined;

      const pos = o.pos === undefined ? undefined : vec3(e, `${label}.pos`, o.pos, "any");
      const rot = o.rot === undefined ? undefined : vec3(e, `${label}.rot`, o.rot, "any");
      const scale = o.scale === undefined ? undefined : vec3(e, `${label}.scale`, o.scale, "positive");

      let mirror: Model3dBuildPart["mirror"];
      if (o.mirror !== undefined) {
        if (typeof o.mirror !== "string" || !(MIRRORS as readonly string[]).includes(o.mirror))
          e.add(`${label}.mirror`, `${JSON.stringify(o.mirror)}는 쓸 수 없음 (가능: ${MIRRORS.join(", ")})`);
        else mirror = o.mirror as Model3dBuildPart["mirror"];
      }

      let repeat: Model3dBuildPart["repeat"];
      if (o.repeat !== undefined) {
        if (!isObj(o.repeat)) e.add(`${label}.repeat`, "{ count, step: [x,y,z] } 객체가 필요");
        else {
          warnUnknown(e, `${label}.repeat`, o.repeat, ["count", "step"]);
          const count = num(e, `${label}.repeat.count`, o.repeat.count, true, { min: 1, int: true, max: L.maxInstances });
          const step = vec3(e, `${label}.repeat.step`, o.repeat.step, "any");
          if (count !== undefined && step) repeat = { count, step };
        }
      }

      let group: string | undefined;
      if (o.group !== undefined) {
        if (typeof o.group !== "string" || !o.group.trim()) e.add(`${label}.group`, "비어 있지 않은 문자열이 필요");
        else group = o.group;
      }

      if (e.list.length === before && name && geom) {
        const part = { ...geom, name, material: o.material as string } as Model3dBuildPart;
        if (pos) part.pos = pos;
        if (rot) part.rot = rot;
        if (scale) part.scale = scale;
        if (mirror) part.mirror = mirror;
        if (repeat && repeat.count > 1) part.repeat = repeat;
        if (group) part.group = group;
        parts.push(part);
      }
    }
  }

  if (e.list.length === 0) {
    // Expanded-name uniqueness + instance limit.
    const total = parts.reduce((n, p) => n + (p.repeat?.count ?? 1) * (MIRROR_COPIES[p.mirror ?? ""] ?? 1), 0);
    if (total > L.maxInstances) {
      e.add("parts", `mirror/repeat 전개 후 인스턴스 ${total}개 — 최대 ${L.maxInstances}개 (한계 초과)`);
    } else {
      const owner = new Map<string, string>();
      parts.forEach((p, i) => {
        for (const inst of expandPart(p)) {
          const prev = owner.get(inst.name);
          if (prev) e.add(`parts[${i}].name`, `복제본 이름 "${inst.name}"이 ${prev}와 겹침 (이름을 바꿔 주세요)`);
          else owner.set(inst.name, `parts[${i}]`);
        }
      });
      parts.forEach((p, i) => {
        if (p.group && owner.has(p.group)) e.add(`parts[${i}].group`, `그룹 이름 "${p.group}"이 부품 이름과 겹침`);
      });
    }
  }

  if (e.list.length) return finish(e);
  const spec: Model3dBuildSpec = { materials, parts };
  if (title) spec.title = title;
  return { spec, warnings: e.warnings };
}

// ── geometry ─────────────────────────────────────────────────────────────────

type Tris = { pos: Float32Array; nrm: Float32Array; idx: Uint32Array };

function fromGeometry(g: BufferGeometry): Tris {
  if (!g.getAttribute("normal")) g.computeVertexNormals();
  const pos = new Float32Array(g.getAttribute("position").array as ArrayLike<number>);
  const nrm = new Float32Array(g.getAttribute("normal").array as ArrayLike<number>);
  const idx = g.index
    ? new Uint32Array(g.index.array as ArrayLike<number>)
    : Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
  g.dispose();
  return { pos, nrm, idx };
}

function merge(list: Tris[]): Tris {
  if (list.length === 1) return list[0];
  const nv = list.reduce((n, t) => n + t.pos.length, 0);
  const ni = list.reduce((n, t) => n + t.idx.length, 0);
  const out: Tris = { pos: new Float32Array(nv), nrm: new Float32Array(nv), idx: new Uint32Array(ni) };
  let vo = 0;
  let io = 0;
  for (const t of list) {
    out.pos.set(t.pos, vo);
    out.nrm.set(t.nrm, vo);
    for (let i = 0; i < t.idx.length; i++) out.idx[io + i] = t.idx[i] + vo / 3;
    vo += t.pos.length;
    io += t.idx.length;
  }
  return out;
}

/** Flat quad/triangle fan with a given outward normal; winding fixed to match the normal. */
function flatPolygon(points: Vector3[], normal: Vector3): Tris {
  const pos = new Float32Array(points.length * 3);
  const nrm = new Float32Array(points.length * 3);
  points.forEach((p, i) => {
    pos.set([p.x, p.y, p.z], i * 3);
    nrm.set([normal.x, normal.y, normal.z], i * 3);
  });
  const idx: number[] = [];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[0];
    const b = points[i];
    const c = points[i + 1];
    const face = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a));
    if (face.dot(normal) >= 0) idx.push(0, i, i + 1);
    else idx.push(0, i + 1, i);
  }
  return { pos, nrm, idx: Uint32Array.from(idx) };
}

/** Untransformed geometry of one part, in its local space. */
function shapeGeometry(s: Model3dBuildShape, warnings: string[], name: string): Tris {
  switch (s.shape) {
    case "box": {
      const [w, h, d] = s.size;
      const maxR = (Math.min(w, h, d) / 2) * 0.999;
      let r = s.radius ?? 0;
      if (r > maxR) {
        warnings.push(`${name}: radius ${r}가 최소 변의 절반 이상이라 ${maxR.toFixed(4)}로 줄임`);
        r = maxR;
      }
      return fromGeometry(r > 0 ? new RoundedBoxGeometry(w, h, d, 3, r) : new BoxGeometry(w, h, d));
    }
    case "cylinder": {
      const segs = s.segments ?? 32;
      const arc = s.arc ?? 360;
      const rt = s.radiusTop ?? s.radius ?? 0;
      const rb = s.radiusBottom ?? s.radius ?? 0;
      // three: θ=0 is +Z and θ grows towards +X (x = r·sinθ, z = r·cosθ) — matches the contract.
      const parts = [fromGeometry(new CylinderGeometry(rt, rb, s.height, segs, 1, !!s.open, 0, arc * DEG))];
      if (arc < 360 && !s.open) {
        // Close the two cut planes so partial cylinders are solid.
        const h = s.height / 2;
        for (const [theta, sign] of [[0, -1], [arc * DEG, 1]] as const) {
          const dir = new Vector3(Math.sin(theta), 0, Math.cos(theta));
          const tangent = new Vector3(Math.cos(theta), 0, -Math.sin(theta)).multiplyScalar(sign);
          const pts = [new Vector3(0, -h, 0), dir.clone().multiplyScalar(rb).setY(-h), dir.clone().multiplyScalar(rt).setY(h), new Vector3(0, h, 0)];
          parts.push(flatPolygon(pts, tangent));
        }
      }
      return merge(parts);
    }
    case "cone":
      return fromGeometry(new ConeGeometry(s.radius, s.height, s.segments ?? 32));
    case "sphere": {
      const w = s.segments ?? 32;
      if (!s.hemisphere) return fromGeometry(new SphereGeometry(s.radius, w, Math.max(2, Math.round(w / 2))));
      const dome = fromGeometry(new SphereGeometry(s.radius, w, Math.max(2, Math.round(w / 4)), 0, Math.PI * 2, 0, Math.PI / 2));
      // Flat bottom cap facing -Y (CircleGeometry faces +Z; rotateX(+90°) turns it to -Y).
      const cap = fromGeometry(new CircleGeometry(s.radius, w).rotateX(Math.PI / 2));
      return merge([dome, cap]);
    }
    case "torus": {
      const tubular = s.segments ?? 48;
      // XY-plane ring, arc starts at +X and goes towards +Y.
      return fromGeometry(new TorusGeometry(s.radius, s.tube, Math.max(8, Math.round(tubular / 3)), tubular, (s.arc ?? 360) * DEG));
    }
    case "capsule": {
      const radial = s.segments ?? 16;
      return fromGeometry(new CapsuleGeometry(s.radius, s.length, Math.max(2, Math.round(radial / 4)), radial));
    }
    case "lathe": {
      // Like the cylinder, φ=0 is +Z and grows towards +X. Points listed bottom → top face outwards.
      const pts = s.points.map(([r, y]) => new Vector2(r, y));
      return fromGeometry(new LatheGeometry(pts, s.segments ?? 32, 0, (s.arc ?? 360) * DEG));
    }
    case "extrude": {
      const shape = new Shape(s.outline.map(([x, y]) => new Vector2(x, y)));
      for (const h of s.holes ?? []) shape.holes.push(new Path(h.map(([x, y]) => new Vector2(x, y))));
      // Keep the declared extents: z in [0, depth] and the outline not grown by the bevel
      // (three's bevel grows outwards by bevelSize and along ±Z by bevelThickness).
      let b = s.bevel ?? 0;
      const maxB = (s.depth / 2) * 0.95;
      if (b > maxB) {
        warnings.push(`${name}: bevel ${b}가 depth의 절반 이상이라 ${maxB.toFixed(4)}로 줄임`);
        b = maxB;
      }
      const g = new ExtrudeGeometry(shape, {
        depth: s.depth - 2 * b,
        steps: 1,
        curveSegments: 1,
        bevelEnabled: b > 0,
        bevelThickness: b,
        bevelSize: b,
        bevelOffset: -b,
        bevelSegments: 3,
      });
      if (b > 0) g.translate(0, 0, b);
      g.deleteAttribute("normal");
      return fromGeometry(g); // non-indexed → flat normals per face
    }
    case "tube": {
      const curve = new CatmullRomCurve3(s.path.map(([x, y, z]) => new Vector3(x, y, z)), !!s.closed);
      const tubular = Math.min(512, Math.max(16, (s.path.length - 1) * 16));
      return fromGeometry(new TubeGeometry(curve, tubular, s.radius, s.segments ?? 12, !!s.closed));
    }
  }
}

/** Applies scale → rot (XYZ, degrees) → pos, then the repeat offset, then mirroring. */
function placeInstance(base: Tris, part: Model3dBuildPart, inst: Instance): Tris {
  const pos = part.pos ?? [0, 0, 0];
  const rot = part.rot ?? [0, 0, 0];
  const scale = part.scale ?? [1, 1, 1];
  const m = new Matrix4().compose(
    new Vector3(pos[0] + inst.offset[0], pos[1] + inst.offset[1], pos[2] + inst.offset[2]),
    new Quaternion().setFromEuler(new Euler(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG, "XYZ")),
    new Vector3(...scale),
  );
  const mx = inst.mirror.includes("x") ? -1 : 1;
  const my = inst.mirror.includes("y") ? -1 : 1;
  const mz = inst.mirror.includes("z") ? -1 : 1;
  m.premultiply(new Matrix4().makeScale(mx, my, mz));

  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(base.pos.slice(), 3));
  g.setAttribute("normal", new Float32BufferAttribute(base.nrm.slice(), 3));
  // applyMatrix4 transforms normals with the normal matrix (inverse-transpose), so mirrored
  // normals keep pointing outwards; only the triangle winding needs flipping.
  g.applyMatrix4(m);
  const out: Tris = {
    pos: new Float32Array(g.getAttribute("position").array as ArrayLike<number>),
    nrm: new Float32Array(g.getAttribute("normal").array as ArrayLike<number>),
    idx: base.idx.slice(),
  };
  g.dispose();
  if (m.determinant() < 0) {
    for (let i = 0; i < out.idx.length; i += 3) {
      const t = out.idx[i + 1];
      out.idx[i + 1] = out.idx[i + 2];
      out.idx[i + 2] = t;
    }
  }
  return out;
}

// ── GLB ──────────────────────────────────────────────────────────────────────

/**
 * spec (from parseBuildSpec) → GLB. Node and mesh names follow the naming rules
 * at the top of this file; material names are the spec.materials keys, and
 * parts sharing a material share one Material. Throws when the triangle limit
 * is exceeded.
 */
export async function buildGlb(
  spec: Model3dBuildSpec,
): Promise<{ glb: Uint8Array; triangles: number; instances: number; warnings: string[] }> {
  const warnings: string[] = [];
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene(spec.title || "Model");
  doc.getRoot().setDefaultScene(scene);

  const materials = new Map<string, Material>();
  const material = (key: string): Material => {
    let m = materials.get(key);
    if (m) return m;
    const def = spec.materials[key];
    if (!def) throw new Error(`없는 머티리얼: ${key}`);
    const color = toLinearColor(def.color) ?? [0.8, 0.8, 0.8];
    const opacity = def.opacity ?? 1;
    m = doc
      .createMaterial(key)
      .setBaseColorFactor([color[0], color[1], color[2], opacity])
      .setMetallicFactor(def.metallic ?? 0)
      .setRoughnessFactor(def.roughness ?? 0.6);
    if (opacity < 1) m.setAlphaMode("BLEND");
    const emissive = def.emissive !== undefined ? toLinearColor(def.emissive) : null;
    if (emissive) {
      const k = def.emissiveStrength ?? 1;
      const raw = emissive.map((c) => c * k);
      if (raw.some((c) => c > 1)) warnings.push(`materials.${key}: emissive × emissiveStrength가 1을 넘어 1로 잘림`);
      m.setEmissiveFactor([clamp01(raw[0]), clamp01(raw[1]), clamp01(raw[2])]);
    } else if (def.emissiveStrength !== undefined) {
      warnings.push(`materials.${key}: emissive 색이 없어 emissiveStrength를 무시함`);
    }
    materials.set(key, m);
    return m;
  };

  const groups = new Map<string, GltfNode>();
  const parentOf = (group: string | undefined): { addChild(n: GltfNode): unknown } => {
    if (!group) return scene;
    let g = groups.get(group);
    if (!g) {
      g = doc.createNode(group);
      scene.addChild(g);
      groups.set(group, g);
    }
    return g;
  };

  let triangles = 0;
  let instances = 0;
  for (const part of spec.parts) {
    const base = shapeGeometry(part, warnings, part.name);
    const list = expandPart(part);
    const tris = base.idx.length / 3;
    if (triangles + tris * list.length > L.maxTriangles) {
      throw new Error(
        `삼각형 수가 한계 ${L.maxTriangles}를 넘음 (${part.name}까지 ${triangles + tris * list.length}개) — segments를 줄이거나 부품/복제 수를 줄여 주세요`,
      );
    }
    const mat = material(part.material);
    const parent = parentOf(part.group);
    for (const inst of list) {
      const t = placeInstance(base, part, inst);
      const vertexCount = t.pos.length / 3;
      const indices = vertexCount <= 0xffff ? Uint16Array.from(t.idx) : t.idx;
      const prim = doc
        .createPrimitive()
        .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(t.pos).setBuffer(buffer))
        .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(t.nrm).setBuffer(buffer))
        .setIndices(doc.createAccessor().setType("SCALAR").setArray(indices).setBuffer(buffer))
        .setMaterial(mat);
      const node = doc.createNode(inst.name).setMesh(doc.createMesh(inst.name).addPrimitive(prim));
      parent.addChild(node);
      triangles += tris;
      instances++;
    }
  }

  const used = new Set(spec.parts.map((p) => p.material));
  for (const k of Object.keys(spec.materials)) if (!used.has(k)) warnings.push(`materials.${k}: 어떤 부품도 쓰지 않아 GLB에 넣지 않음`);

  const glb = await new NodeIO().writeBinary(doc);
  return { glb, triangles, instances, warnings };
}
