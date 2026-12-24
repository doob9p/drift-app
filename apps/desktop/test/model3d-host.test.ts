import { describe, expect, it, vi } from "vitest";
import { createModel3dHost, describeModel, MODEL3D_TOOLS, type Model3dHostDeps } from "../electron/model3d-host";
import type { Model3dManifest, Model3dStats } from "../src/shared/model3d-types";

const manifest: Model3dManifest = {
  id: "chest-1a2b3c4d",
  title: "보물상자",
  current: 1,
  versions: [{ n: 1, at: 0, label: "보물상자", source: "generate" }],
};
const stats: Model3dStats = {
  meshes: [{ name: "Box", triangles: 12, material: "Wood" }],
  materials: [{ name: "Wood", baseColor: [0.5, 0.3, 0.1, 1], metallic: 0, roughness: 0.8, hasBaseColorTexture: true }],
  textures: [],
  animations: [],
  triangles: 12,
  bbox: { min: [0, 0, 0], max: [1, 0.5, 0.6] },
  fileBytes: 2048,
};
const PNG = "data:image/png;base64,AAAA";

function setup(over: { resolve?: unknown } = {}) {
  const asks: Record<string, unknown>[] = [];
  const tells: Record<string, unknown>[] = [];
  const engine = {
    create: vi.fn(async () => manifest),
    importFile: vi.fn(async () => manifest),
    manifest: vi.fn(async () => manifest),
    stats: vi.fn(async () => stats),
    edit: vi.fn(async () => ({ manifest, stats })),
    revert: vi.fn(async () => manifest),
    exportTo: vi.fn(async (_id: string, out: string) => ({ path: out, bytes: 4096 })),
    addVersion: vi.fn(async () => ({ manifest, stats })),
    readSpec: vi.fn(async (): Promise<unknown> => null),
  };
  const build = {
    parseBuildSpec: vi.fn((raw: unknown) =>
      raw && typeof raw === "object" && "parts" in raw
        ? { spec: raw as never }
        : { errors: ["parts: required", "materials: required"] }
    ),
    buildGlb: vi.fn(async () => ({ glb: new Uint8Array([7]), triangles: 120, instances: 6, warnings: ["unknown field foo"] })),
  };
  const deps: Model3dHostDeps = {
    engine: engine as unknown as Model3dHostDeps["engine"],
    build,
    ask: async (p) => {
      asks.push(p);
      if (p.op === "open") return { cardId: "m3d-1" };
      if (p.op === "resolve") return over.resolve ?? { cardId: "m3d-1", modelId: manifest.id };
      if (p.op === "snapshot") return { image: PNG };
      return { ok: true };
    },
    tell: (p) => tells.push(p),
  };
  return { host: createModel3dHost(deps), engine, build, asks, tells };
}

describe("model3d host", () => {
  it("declares every tool it handles", () => {
    expect(MODEL3D_TOOLS.map((t) => t.name)).toEqual([
      "model3d_build",
      "model3d_import",
      "model3d_view",
      "model3d_edit",
      "model3d_versions",
      "model3d_export",
    ]);
  });

  it("rejects bad input", async () => {
    const { host } = setup();
    expect((await host.handleTool("c", "model3d_generate", { prompt: "x" })).error).toMatch(/Unknown tool|No 3D/);
    expect((await host.handleTool("c", "model3d_edit", { ops: [{ op: "nope" }], label: "x" })).error).toMatch(/ops\[0\]/);
    expect((await host.handleTool("c", "model3d_export", { target: "web", path: "/tmp/a.obj" })).error).toMatch(/\.glb/);
    expect((await host.handleTool("c", "model3d_import", { path: "a.glb" })).error).toMatch(/absolute/);
  });

  it("edits through the engine, reloads the card and clears busy even on failure", async () => {
    const { host, engine, asks, tells } = setup();
    const ok = await host.handleTool("c", "model3d_edit", { ops: [{ op: "scale", factor: 2 }], label: "두 배" });
    expect(ok.error).toBeUndefined();
    expect(engine.edit).toHaveBeenCalledWith(manifest.id, [{ op: "scale", factor: 2 }], "두 배");
    expect(asks.map((a) => a.op)).toContain("reload");
    engine.edit.mockRejectedValueOnce(new Error("boom"));
    const bad = await host.handleTool("c", "model3d_edit", { ops: [{ op: "groundCenter" }], label: "x" });
    expect(bad.error).toBe("boom");
    expect(tells.at(-1)).toMatchObject({ op: "busy", text: null });
  });

  it("passes board errors through (no card)", async () => {
    const { host } = setup({ resolve: { error: "No 3D cards on the Drift board." } });
    expect((await host.handleTool("c", "model3d_view", {})).error).toMatch(/No 3D cards/);
  });

  it("exports for web with embed code", async () => {
    const { host, engine } = setup();
    const r = await host.handleTool("c", "model3d_export", { target: "web", path: "/tmp/out/chest.glb" });
    expect(engine.exportTo).toHaveBeenCalledWith(manifest.id, "/tmp/out/chest.glb", "web");
    expect(r.text).toContain('src="chest.glb"');
  });

  it("describes size, meshes and materials", () => {
    const text = describeModel(manifest, stats);
    expect(text).toContain("x 1 y 0.5 z 0.6");
    expect(text).toContain("Box [12 tris, Wood]");
    expect(text).toContain("roughness 0.8");
  });

  it("build without card: opens a new card and stores the spec with v1", async () => {
    const { host, engine, asks } = setup();
    const spec = { title: "의자", materials: {}, parts: [] };
    const r = await host.handleTool("c", "model3d_build", { spec });
    expect(r.error).toBeUndefined();
    expect(asks.map((a) => a.op)).toEqual(["open", "attach", "snapshot"]);
    expect(engine.create).toHaveBeenCalledWith(expect.objectContaining({ title: "의자", source: "build", spec }));
    expect(r.text).toContain("6 parts, 120 triangles");
    expect(r.text).toContain("warning: unknown field foo");
    expect(r.image).toBeTruthy();
  });

  it("build with card: adds a version to that card and reloads it", async () => {
    const { host, engine, asks } = setup();
    const spec = { materials: {}, parts: [] };
    const r = await host.handleTool("c", "model3d_build", { spec, card: "보물상자", label: "손잡이 추가" });
    expect(r.error).toBeUndefined();
    expect(engine.addVersion).toHaveBeenCalledWith(manifest.id, expect.objectContaining({ label: "손잡이 추가", source: "build", spec }));
    expect(engine.create).not.toHaveBeenCalled();
    expect(asks.map((a) => a.op)).toEqual(["resolve", "reload", "snapshot"]);
  });

  it("build reports every spec problem at once and builds nothing", async () => {
    const { host, build, engine } = setup();
    const r = await host.handleTool("c", "model3d_build", { spec: {} });
    expect(r.error).toContain("parts: required");
    expect(r.error).toContain("materials: required");
    expect(build.buildGlb).not.toHaveBeenCalled();
    expect(engine.create).not.toHaveBeenCalled();
  });

  it("view spec:true returns the stored spec, or explains why there is none", async () => {
    const { host, engine } = setup();
    expect((await host.handleTool("c", "model3d_view", { spec: true })).error).toMatch(/not made with model3d_build/);
    engine.readSpec.mockResolvedValueOnce({ parts: [{ name: "Seat" }] });
    const r = await host.handleTool("c", "model3d_view", { spec: true });
    expect(JSON.parse(r.text!)).toEqual({ parts: [{ name: "Seat" }] });
    expect(r.image).toBeUndefined();
  });
});
