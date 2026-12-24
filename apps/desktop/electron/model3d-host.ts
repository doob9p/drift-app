/**
 * `model3d_*` MCP tools: glue between Claude, the part builder
 * (model3d-build.ts), the GLB engine (model3d-engine.ts) and the 3D card in the
 * renderer (asked through the same channel as the pdf_* / web_* tools).
 *
 * No Electron imports, so it can be unit-tested with fakes.
 */
import path from "node:path";
import {
  parseModel3dOp,
  type Model3dBuildSpec,
  type Model3dManifest,
  type Model3dOp,
  type Model3dStats,
} from "../src/shared/model3d-types";
import type { Model3dEngine } from "./model3d-engine";

export type Model3dToolResult = { text?: string; image?: { data: string; mimeType: string }; error?: string };

export type Model3dHostDeps = {
  engine: Pick<
    Model3dEngine,
    "create" | "importFile" | "manifest" | "stats" | "edit" | "addVersion" | "readSpec" | "revert" | "exportTo"
  >;
  /** electron/model3d-build.ts (injected so tests can fake it). */
  build: {
    parseBuildSpec(raw: unknown): { spec: Model3dBuildSpec; warnings?: string[] } | { errors: string[] };
    buildGlb(spec: Model3dBuildSpec): Promise<{ glb: Uint8Array; triangles: number; instances: number; warnings: string[] }>;
  };
  /** Ask the renderer (board) and wait for its answer. */
  ask: (payload: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;
  /** Fire-and-forget message to the renderer. */
  tell: (payload: Record<string, unknown>) => void;
};

export const MODEL3D_TOOLS = [
  {
    name: "model3d_build",
    description:
      "Build a 3D model yourself from parts (free, instant, no AI service) and show it in a 3D card. Good for furniture, props, buildings, tools, vehicles, game assets, low-poly / stylized objects, anything with exact sizes. Pass card to replace that card's model with a new version (send the FULL updated spec; get the current one with model3d_view spec:true). Units meters, y up, the object should sit on y=0 and face +z. Colors '#rrggbb'. Shapes (all axis Y unless noted): box {size:[w,h,d], radius?}; cylinder {radius | radiusTop+radiusBottom, height, arc? deg from +z towards +x, open?}; cone {radius, height}; sphere {radius, hemisphere?}; torus {radius, tube, arc?} (XY plane, arc from +x towards +y); capsule {radius, length}; lathe {points:[[r,y]...] listed bottom to top} (spun around Y); extrude {outline:[[x,y]...], holes?, depth, bevel?} (XY outline pushed along +z from z=0); tube {path:[[x,y,z]...], radius} (open ends). Copies are named name_2, name_3 (repeat) and name_mx, name_mz, name_mxz (mirror). Every part: name (unique), material (key of materials), pos, rot (deg XYZ), scale, mirror ('x' | 'z' | 'xz' ...: adds mirrored copies), repeat {count, step} (copies), group. Build in layers: main body first, then trims, then small details (rivets, handles); give small round parts segments 8-12 to keep the triangle count low for web/mobile. After it returns, LOOK at the picture: fix anything floating, intersecting wrongly or out of proportion with another model3d_build call on the same card before telling the user it is done.",
    inputSchema: {
      type: "object",
      properties: {
        spec: {
          type: "object",
          description: "{ title?, materials: { name: { color, metallic?, roughness?, emissive?, emissiveStrength?, opacity? } }, parts: [ ... ] }",
        },
        card: { type: "string", description: "Existing 3D card id or title to update (omit for a new card)" },
        label: { type: "string", description: "Short version label in the user's language" },
      },
      required: ["spec"],
    },
  },
  {
    name: "model3d_import",
    description: "Open a local .glb or .gltf file in a new 3D card (linked to this session) so it can be viewed, edited and exported.",
    inputSchema: { type: "object", properties: { path: { type: "string" }, title: { type: "string" } }, required: ["path"] },
  },
  {
    name: "model3d_view",
    description:
      "Look at a 3D card: stats (meshes, materials with PBR values, textures, triangles, size in meters, file size), versions, and a picture. view: sheet (2x2 front/side/top/iso, default), front, side, top, iso or current (what the user sees).",
    inputSchema: {
      type: "object",
      properties: {
        card: { type: "string", description: "3D card id or title; defaults to the card linked to this session" },
        view: { type: "string", enum: ["sheet", "front", "side", "top", "iso", "current"] },
        spec: { type: "boolean", description: "Return the model3d_build spec of the current version (no picture)" },
      },
    },
  },
  {
    name: "model3d_edit",
    description:
      "Edit the model in a 3D card; saves a new version the user can revert. ops run in order. target = mesh or material name from model3d_view (omit for all). Colors are 0-1 linear RGB(A). ops: {op:'material', target?, baseColor?[r,g,b,a], metallic?, roughness?, emissive?[r,g,b]} | {op:'tint', target?, color:[r,g,b]} (multiplies, e.g. warmer/darker) | {op:'scale', factor} | {op:'fitSize', size} (largest side in meters) | {op:'rotate', axis:'x'|'y'|'z', degrees} | {op:'groundCenter'} (sit on y=0, centered) | {op:'removeMesh', target} | {op:'renameMesh', target, name} | {op:'simplify', ratio} (keep ratio of triangles) | {op:'optimize'} (dedup/weld/meshopt compress for web) | {op:'turntable', seconds} (looping Y rotation animation). For shape changes (adding or reshaping parts) on a model made with model3d_build, rebuild it with model3d_build on the same card; other models can't be reshaped yet. Check the returned picture before telling the user it worked.",
    inputSchema: {
      type: "object",
      properties: {
        card: { type: "string" },
        ops: { type: "array", items: { type: "object" } },
        label: { type: "string", description: "Short version label in the user's language, e.g. '금속 녹슨 느낌'" },
      },
      required: ["ops", "label"],
    },
  },
  {
    name: "model3d_versions",
    description: "List a 3D card's versions, or pass revert (a version number) to show that version again.",
    inputSchema: { type: "object", properties: { card: { type: "string" }, revert: { type: "number" } } },
  },
  {
    name: "model3d_export",
    description:
      "Write the 3D card's current model to a .glb file. target web: compressed (meshopt) for websites/apps, returns embed code too; game: uncompressed GLB for Unity/Unreal/Godot; raw: as is. path must be an absolute .glb path (e.g. inside the user's project public/assets folder).",
    inputSchema: {
      type: "object",
      properties: { card: { type: "string" }, target: { type: "string", enum: ["web", "game", "raw"] }, path: { type: "string" } },
      required: ["target", "path"],
    },
  },
] as const;

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function kb(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Compact text Claude can reason about. */
export function describeModel(m: Model3dManifest, s: Model3dStats): string {
  const size = s.bbox.max.map((v, i) => r3(v - s.bbox.min[i]!));
  const lines = [
    `model ${m.id} "${m.title}" v${m.current} of ${m.versions.length}`,
    `size (m): x ${size[0]} y ${size[1]} z ${size[2]}; triangles ${s.triangles}; file ${kb(s.fileBytes)}`,
    `meshes: ${s.meshes.map((x) => `${x.name || "(unnamed)"} [${x.triangles} tris${x.material ? `, ${x.material}` : ""}]`).join("; ") || "none"}`,
    `materials: ${
      s.materials
        .map((x) => {
          const parts = [] as string[];
          if (x.baseColor) parts.push(`baseColor ${x.baseColor.map(r3).join(",")}`);
          if (x.metallic !== undefined) parts.push(`metallic ${r3(x.metallic)}`);
          if (x.roughness !== undefined) parts.push(`roughness ${r3(x.roughness)}`);
          if (x.hasBaseColorTexture) parts.push("texture");
          return `${x.name || "(unnamed)"} (${parts.join(", ")})`;
        })
        .join("; ") || "none"
    }`,
  ];
  if (s.textures.length) {
    lines.push(`textures: ${s.textures.map((x) => `${x.name || "?"} ${x.width ?? "?"}x${x.height ?? "?"} ${x.mimeType} ${kb(x.bytes)}`).join("; ")}`);
  }
  if (s.animations.length) lines.push(`animations: ${s.animations.join(", ")}`);
  return lines.join("\n");
}

function imageFromDataUrl(url: unknown): { data: string; mimeType: string } | undefined {
  if (typeof url !== "string") return undefined;
  const m = /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec(url);
  return m ? { mimeType: m[1]!, data: m[2]! } : undefined;
}

export function webEmbedSnippet(fileName: string): string {
  return [
    "<!-- <model-viewer> (Google): handles meshopt-compressed GLB -->",
    '<script type="module" src="https://cdn.jsdelivr.net/npm/@google/model-viewer@4.0.0/dist/model-viewer.min.js"></script>',
    `<model-viewer src="${fileName}" camera-controls auto-rotate shadow-intensity="1" style="width:100%;height:480px"></model-viewer>`,
    "",
    "// three.js: register the meshopt decoder",
    "// import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';",
    "// loader.setMeshoptDecoder(MeshoptDecoder);",
  ].join("\n");
}

export function createModel3dHost(deps: Model3dHostDeps) {
  type Resolved = { cardId: string; modelId: string };

  async function resolve(claudeCardId: string, card: unknown): Promise<Resolved | { error: string }> {
    const r = (await deps.ask({ op: "resolve", claudeCardId, card: typeof card === "string" ? card : "" })) as
      | { cardId?: string; modelId?: string; error?: string }
      | null;
    if (!r) return { error: "The Drift board did not answer." };
    if (r.error) return { error: r.error };
    if (!r.cardId || !r.modelId) return { error: "That 3D card has no model yet." };
    return { cardId: r.cardId, modelId: r.modelId };
  }

  async function picture(cardId: string, view: string = "sheet") {
    const r = (await deps.ask({ op: "snapshot", cardId, view }, 30_000)) as { image?: string; error?: string } | null;
    const image = imageFromDataUrl(r?.image);
    return image ? { image } : { error: r?.error || "no picture" };
  }

  async function reload(cardId: string): Promise<void> {
    await deps.ask({ op: "reload", cardId }, 60_000);
  }

  async function summary(cardId: string, modelId: string, view = "sheet"): Promise<Model3dToolResult> {
    const [m, s] = await Promise.all([deps.engine.manifest(modelId), deps.engine.stats(modelId)]);
    const pic = await picture(cardId, view);
    const text = `card ${cardId}\n${describeModel(m, s)}`;
    return "image" in pic ? { text, image: pic.image } : { text: `${text}\n(picture unavailable: ${pic.error})` };
  }

  async function importModel(claudeCardId: string, a: Record<string, unknown>): Promise<Model3dToolResult> {
    const file = typeof a.path === "string" ? a.path.trim() : "";
    if (!file || !path.isAbsolute(file)) return { error: "path must be an absolute .glb or .gltf path." };
    const title = typeof a.title === "string" && a.title.trim() ? a.title.trim() : undefined;
    const m = await deps.engine.importFile(file, title);
    const opened = (await deps.ask({ op: "open", claudeCardId, title: m.title, modelId: m.id }, 60_000)) as
      | { cardId?: string; error?: string }
      | null;
    if (!opened?.cardId) return { error: opened?.error || "Could not open a 3D card." };
    return summary(opened.cardId, m.id);
  }

  async function buildModel(claudeCardId: string, a: Record<string, unknown>): Promise<Model3dToolResult> {
    const parsed = deps.build.parseBuildSpec(a.spec);
    if ("errors" in parsed) return { error: `spec has problems, fix and call again:\n- ${parsed.errors.join("\n- ")}` };
    const { spec } = parsed;
    const built = await deps.build.buildGlb(spec);
    const label =
      (typeof a.label === "string" && a.label.trim().slice(0, 80)) || spec.title?.trim() || "build";
    const warnings = [...(parsed.warnings ?? []), ...built.warnings];
    const notes = [`${built.instances} parts, ${built.triangles} triangles`, ...warnings.map((w) => `warning: ${w}`)];
    // Keep what Claude sent ('#rrggbb' colors etc.), not the normalized form, so model3d_view spec:true round-trips.
    const stored = a.spec;

    if (typeof a.card === "string" && a.card.trim()) {
      const target = await resolve(claudeCardId, a.card);
      if ("error" in target) return target;
      await deps.engine.addVersion(target.modelId, { glb: built.glb, label, source: "build", spec: stored });
      await reload(target.cardId);
      const r = await summary(target.cardId, target.modelId);
      return { ...r, text: `${r.text}\n${notes.join("\n")}` };
    }

    const title = spec.title?.trim() || label;
    const opened = (await deps.ask({ op: "open", claudeCardId, title })) as { cardId?: string; error?: string } | null;
    if (!opened?.cardId) return { error: opened?.error || "Could not open a 3D card." };
    const m = await deps.engine.create({ title, glb: built.glb, source: "build", label, spec: stored });
    const attached = (await deps.ask({ op: "attach", cardId: opened.cardId, modelId: m.id }, 60_000)) as { error?: string } | null;
    if (attached?.error) return { error: attached.error };
    const r = await summary(opened.cardId, m.id);
    return { ...r, text: `${r.text}\n${notes.join("\n")}` };
  }

  async function handleTool(claudeCardId: string, tool: string, rawArgs: unknown): Promise<Model3dToolResult> {
    const a = (rawArgs && typeof rawArgs === "object" ? rawArgs : {}) as Record<string, unknown>;
    try {
      if (tool === "model3d_import") return await importModel(claudeCardId, a);
      if (tool === "model3d_build") return await buildModel(claudeCardId, a);

      const target = await resolve(claudeCardId, a.card);
      if ("error" in target) return target;
      const { cardId, modelId } = target;

      if (tool === "model3d_view") {
        if (a.spec === true) {
          const spec = await deps.engine.readSpec(modelId);
          return spec
            ? { text: JSON.stringify(spec) }
            : { error: "The current version was not made with model3d_build (generated, imported, or changed by model3d_edit), so it has no spec." };
        }
        const view = typeof a.view === "string" ? a.view : "sheet";
        return await summary(cardId, modelId, view);
      }
      if (tool === "model3d_edit") {
        const rawOps = Array.isArray(a.ops) ? a.ops : [];
        if (!rawOps.length) return { error: "ops is empty." };
        const ops: Model3dOp[] = [];
        for (const [i, raw] of rawOps.entries()) {
          const op = parseModel3dOp(raw);
          if (typeof op === "string") return { error: `ops[${i}]: ${op}` };
          ops.push(op);
        }
        const label = typeof a.label === "string" && a.label.trim() ? a.label.trim().slice(0, 80) : ops.map((o) => o.op).join(", ");
        deps.tell({ op: "busy", cardId, text: label });
        try {
          await deps.engine.edit(modelId, ops, label);
        } finally {
          deps.tell({ op: "busy", cardId, text: null });
        }
        await reload(cardId);
        return await summary(cardId, modelId);
      }
      if (tool === "model3d_versions") {
        if (typeof a.revert === "number") {
          await deps.engine.revert(modelId, Math.round(a.revert));
          await reload(cardId);
        }
        const m = await deps.engine.manifest(modelId);
        return {
          text: m.versions
            .map((v) => `${v.n === m.current ? "*" : " "} v${v.n} ${new Date(v.at).toISOString()} ${v.source}: ${v.label}`)
            .join("\n"),
        };
      }
      if (tool === "model3d_export") {
        const out = typeof a.path === "string" ? a.path.trim() : "";
        if (!out || !path.isAbsolute(out) || !/\.glb$/i.test(out)) return { error: "path must be an absolute path ending in .glb" };
        const t = a.target === "game" || a.target === "raw" ? a.target : "web";
        const r = await deps.engine.exportTo(modelId, out, t);
        const lines = [`wrote ${r.path} (${kb(r.bytes)}, ${t})`];
        if (t === "web") lines.push("", webEmbedSnippet(path.basename(r.path)));
        return { text: lines.join("\n") };
      }
      return { error: `Unknown tool: ${tool}` };
    } catch (err) {
      return { error: errText(err) };
    }
  }

  return { handleTool };
}
