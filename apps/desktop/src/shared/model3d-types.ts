/**
 * Contract for the 3D model card (Model3dCard). Shared by the main-process
 * engine (electron/model3d-engine.ts), the part builder
 * (electron/model3d-build.ts) and the renderer viewer (renderer/model3d-view.ts).
 *
 * Pure types + tiny pure helpers only: no Node, no DOM, no three.js imports.
 */

/** One model on disk: a folder with versioned GLB files. */
export type Model3dVersion = {
  /** 1-based, increasing. File: `<modelDir>/v<n>.glb`. */
  n: number;
  /** Epoch ms. */
  at: number;
  /** Short human label in the user's language, e.g. "생성: 나무 보물상자", "금속 녹슨 느낌". */
  label: string;
  /** What produced this version. */
  source: "generate" | "import" | "edit" | "build";
  /** Engine ops applied to the previous version (source "edit"). */
  ops?: Model3dOp[];
};

/** `<modelDir>/model.json` */
export type Model3dManifest = {
  id: string;
  title: string;
  /** Version shown in the card. */
  current: number;
  versions: Model3dVersion[];
  /** Generation request that created v1, if any. */
  generation?: { provider: string; prompt?: string; imagePath?: string; taskId?: string };
};

/** Mesh/material summary so Claude can reason about the model without pixels. */
export type Model3dStats = {
  meshes: { name: string; triangles: number; material?: string }[];
  materials: {
    name: string;
    baseColor?: [number, number, number, number];
    metallic?: number;
    roughness?: number;
    emissive?: [number, number, number];
    hasBaseColorTexture: boolean;
  }[];
  textures: { name: string; mimeType: string; width?: number; height?: number; bytes: number }[];
  animations: string[];
  triangles: number;
  /** Axis-aligned bounds in model units (meters by glTF convention). */
  bbox: { min: [number, number, number]; max: [number, number, number] };
  fileBytes: number;
};

/**
 * Edits the engine can apply without Blender. Targets select by mesh/material
 * name (exact, case-insensitive) — omit to apply to all.
 */
export type Model3dOp =
  | { op: "material"; target?: string; baseColor?: [number, number, number, number]; metallic?: number; roughness?: number; emissive?: [number, number, number] }
  /** Multiplies base color (incl. texture tint) — "warmer", "darker". */
  | { op: "tint"; target?: string; color: [number, number, number] }
  | { op: "scale"; factor: number }
  /** Uniform scale so the largest bbox side equals `size` (meters). */
  | { op: "fitSize"; size: number }
  | { op: "rotate"; axis: "x" | "y" | "z"; degrees: number }
  /** Move so the model sits on y=0 and is centered on x/z. */
  | { op: "groundCenter" }
  | { op: "removeMesh"; target: string }
  | { op: "renameMesh"; target: string; name: string }
  /** Keep ~ratio of triangles (0.01–1). */
  | { op: "simplify"; ratio: number; error?: number }
  /** Dedup, prune, weld, meshopt-compress geometry for web/app delivery. */
  | { op: "optimize"; compress?: "meshopt" | "none" }
  /** Adds a looping turntable rotation animation around Y. */
  | { op: "turntable"; seconds: number };

export type Model3dExportTarget = "web" | "game" | "raw";

/** Clamp/validate an untrusted op from MCP args. Returns error string on bad input. */
export function parseModel3dOp(raw: unknown): Model3dOp | string {
  if (!raw || typeof raw !== "object") return "op must be an object";
  const o = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const vec = (v: unknown, len: number) =>
    Array.isArray(v) && v.length === len && v.every((x) => typeof x === "number" && Number.isFinite(x))
      ? (v.map((x) => Math.min(1, Math.max(0, x as number))) as number[])
      : undefined;
  switch (o.op) {
    case "material":
      return {
        op: "material",
        target: str(o.target),
        baseColor: vec(o.baseColor, 4) as [number, number, number, number] | undefined,
        metallic: num(o.metallic) === undefined ? undefined : Math.min(1, Math.max(0, num(o.metallic)!)),
        roughness: num(o.roughness) === undefined ? undefined : Math.min(1, Math.max(0, num(o.roughness)!)),
        emissive: vec(o.emissive, 3) as [number, number, number] | undefined,
      };
    case "tint": {
      const color = vec(o.color, 3) as [number, number, number] | undefined;
      return color ? { op: "tint", target: str(o.target), color } : "tint needs color [r,g,b] 0-1";
    }
    case "scale": {
      const f = num(o.factor);
      return f && f > 0 && f <= 1000 ? { op: "scale", factor: f } : "scale needs factor > 0";
    }
    case "fitSize": {
      const s = num(o.size);
      return s && s > 0 ? { op: "fitSize", size: s } : "fitSize needs size > 0 (meters)";
    }
    case "rotate": {
      const d = num(o.degrees);
      return (o.axis === "x" || o.axis === "y" || o.axis === "z") && d !== undefined
        ? { op: "rotate", axis: o.axis, degrees: d }
        : "rotate needs axis x|y|z and degrees";
    }
    case "groundCenter":
      return { op: "groundCenter" };
    case "removeMesh": {
      const t = str(o.target);
      return t ? { op: "removeMesh", target: t } : "removeMesh needs target";
    }
    case "renameMesh": {
      const t = str(o.target);
      const n = str(o.name);
      return t && n ? { op: "renameMesh", target: t, name: n } : "renameMesh needs target and name";
    }
    case "simplify": {
      const r = num(o.ratio);
      return r && r > 0 && r <= 1
        ? { op: "simplify", ratio: Math.max(0.01, r), error: num(o.error) }
        : "simplify needs ratio in (0, 1]";
    }
    case "optimize":
      return { op: "optimize", compress: o.compress === "none" ? "none" : "meshopt" };
    case "turntable": {
      const s = num(o.seconds);
      return s && s > 0 ? { op: "turntable", seconds: s } : "turntable needs seconds > 0";
    }
    default:
      return `unknown op: ${String(o.op)}`;
  }
}

// ── model3d_build: models Claude describes as parts (no AI service, free) ──────

/** Color: "#rrggbb" (sRGB, what Claude usually thinks in) or [r,g,b] linear 0-1. */
export type Model3dBuildColor = string | [number, number, number];

export type Model3dBuildMaterial = {
  color: Model3dBuildColor;
  metallic?: number;
  roughness?: number;
  emissive?: Model3dBuildColor;
  emissiveStrength?: number;
  /** 0-1; < 1 makes the material blend. */
  opacity?: number;
};

/** One primitive. Units: meters; rotations: degrees (XYZ order). */
export type Model3dBuildShape =
  /** radius > 0 rounds the edges. */
  | { shape: "box"; size: [number, number, number]; radius?: number }
  /** Axis Y. arc (deg, default 360) makes a partial cylinder starting at +Z going towards +X; open = no caps. */
  | { shape: "cylinder"; radius?: number; radiusTop?: number; radiusBottom?: number; height: number; segments?: number; arc?: number; open?: boolean }
  | { shape: "cone"; radius: number; height: number; segments?: number }
  /** hemisphere: top half only. */
  | { shape: "sphere"; radius: number; segments?: number; hemisphere?: boolean }
  /** Ring in the XY plane; arc (deg) for a partial ring. */
  | { shape: "torus"; radius: number; tube: number; arc?: number; segments?: number }
  /** Axis Y; length = straight part between the two half spheres. */
  | { shape: "capsule"; radius: number; length: number; segments?: number }
  /** Profile [[r, y], ...] spun around Y (vases, bottles, columns, bowls). */
  | { shape: "lathe"; points: [number, number][]; segments?: number; arc?: number }
  /** 2D outline [[x, y], ...] (XY plane) pushed along +Z by depth; bevel rounds the edge. holes = inner outlines. */
  | { shape: "extrude"; outline: [number, number][]; holes?: [number, number][][]; depth: number; bevel?: number }
  /** Round tube along a smooth curve through points (pipes, cables, handles, branches). */
  | { shape: "tube"; path: [number, number, number][]; radius: number; closed?: boolean; segments?: number };

export type Model3dBuildPart = Model3dBuildShape & {
  /** Unique part name (becomes the mesh/node name; model3d_edit targets use it). */
  name: string;
  /** Key in spec.materials. */
  material: string;
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
  /** Also add mirrored copies across these axes (e.g. "x" for left/right pairs, "xz" for 4 legs). */
  mirror?: "x" | "y" | "z" | "xz" | "xy" | "yz" | "xyz";
  /** Add count copies in total, each offset by step from the previous (planks, rivets, steps). */
  repeat?: { count: number; step: [number, number, number] };
  /** Name of a group this part belongs to (node hierarchy for animation / editing). */
  group?: string;
};

export type Model3dBuildSpec = {
  /** Card / model title in the user's language. */
  title?: string;
  materials: Record<string, Model3dBuildMaterial>;
  parts: Model3dBuildPart[];
};

/** Hard limits so a bad spec can't freeze Drift. */
export const MODEL3D_BUILD_LIMITS = {
  maxParts: 400,
  /** After mirror / repeat expansion. */
  maxInstances: 2000,
  maxTriangles: 500_000,
  maxPoints: 512,
  maxSegments: 128,
  maxSize: 1000,
} as const;
