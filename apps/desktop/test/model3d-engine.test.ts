import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Document, NodeIO } from "@gltf-transform/core";
import { createModel3dEngine } from "../electron/model3d-engine";

/** Minimal PNG: signature + IHDR (4x2). Enough for header-size parsing. */
function tinyPng(): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const v = new DataView(b.buffer);
  v.setUint32(8, 13);
  b.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  v.setUint32(16, 4);
  v.setUint32(20, 2);
  b.set([8, 6, 0, 0, 0], 24);
  return b;
}

/** Two unit cubes ("Box" with "Wood", "Lid" with "Metal") side by side. */
function cubeDoc(): Document {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const p = [
    [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5],
    [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5],
  ].flat();
  const idx = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5];
  const tex = doc.createTexture("grain").setMimeType("image/png").setImage(tinyPng());
  const wood = doc.createMaterial("Wood").setBaseColorFactor([0.6, 0.4, 0.2, 1]).setBaseColorTexture(tex);
  const metal = doc.createMaterial("Metal").setBaseColorFactor([0.8, 0.8, 0.8, 1]).setMetallicFactor(1);
  const scene = doc.createScene("Scene");
  doc.getRoot().setDefaultScene(scene);
  const make = (name: string, mat: typeof wood, x: number) => {
    const pos = doc.createAccessor().setType("VEC3").setArray(new Float32Array(p)).setBuffer(buffer);
    const ind = doc.createAccessor().setType("SCALAR").setArray(new Uint16Array(idx)).setBuffer(buffer);
    const prim = doc.createPrimitive().setAttribute("POSITION", pos).setIndices(ind).setMaterial(mat);
    const mesh = doc.createMesh(name).addPrimitive(prim);
    scene.addChild(doc.createNode(name).setMesh(mesh).setTranslation([x, 0, 0]));
  };
  make("Box", wood, 0);
  make("Lid", metal, 2);
  return doc;
}

const close = (a: number[], b: number[], eps = 1e-3) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i]!, -Math.log10(eps)));

describe("model3d engine", () => {
  let root: string;
  let glb: Uint8Array;
  let engine: ReturnType<typeof createModel3dEngine>;

  beforeAll(async () => {
    root = mkdtempSync(path.join(tmpdir(), "model3d-"));
    engine = createModel3dEngine(path.join(root, "models"));
    glb = await new NodeIO().writeBinary(cubeDoc());
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("creates v1 and reports stats", async () => {
    const m = await engine.create({ title: "Treasure Chest", glb, source: "generate", label: "생성", generation: { provider: "test", prompt: "chest" } });
    expect(m.id).toMatch(/^treasure-chest-[0-9a-f]{8}$/);
    expect(m.current).toBe(1);
    expect(existsSync(path.join(root, "models", m.id, "v1.glb"))).toBe(true);
    expect(existsSync(path.join(root, "models", m.id, "model.json"))).toBe(true);
    expect((await engine.manifest(m.id)).generation?.prompt).toBe("chest");

    const s = await engine.stats(m.id);
    expect(s.triangles).toBe(24);
    expect(s.meshes).toEqual([
      { name: "Box", triangles: 12, material: "Wood" },
      { name: "Lid", triangles: 12, material: "Metal" },
    ]);
    expect(s.materials.map((x) => x.name)).toEqual(["Wood", "Metal"]);
    expect(s.materials[0]!.hasBaseColorTexture).toBe(true);
    expect(s.textures).toEqual([{ name: "grain", mimeType: "image/png", width: 4, height: 2, bytes: 33 }]);
    close(s.bbox.min, [-0.5, -0.5, -0.5]);
    close(s.bbox.max, [2.5, 0.5, 0.5]);
    expect(s.fileBytes).toBe(glb.byteLength);
  });

  it("applies every op, versions, reverts and exports", async () => {
    const { id } = await engine.create({ title: "보물상자", glb, source: "import", label: "가져오기" });
    expect(id).toMatch(/^model-[0-9a-f]{8}$/);

    let r = await engine.edit(id, [
      { op: "material", target: "wood", baseColor: [1, 0, 0, 1], roughness: 0.2, metallic: 0.5, emissive: [0, 0, 0.1] },
      { op: "tint", target: "METAL", color: [0.5, 0.5, 0.5] },
    ], "색 바꾸기");
    expect(r.manifest.current).toBe(2);
    const wood = r.stats.materials.find((m) => m.name === "Wood")!;
    close(wood.baseColor!, [1, 0, 0, 1]);
    expect(wood.roughness).toBeCloseTo(0.2);
    expect(wood.metallic).toBeCloseTo(0.5);
    close(wood.emissive!, [0, 0, 0.1]);
    close(r.stats.materials.find((m) => m.name === "Metal")!.baseColor!, [0.4, 0.4, 0.4, 1]);

    r = await engine.edit(id, [{ op: "tint", color: [0.5, 1, 1] }], "전체 어둡게");
    close(r.stats.materials.find((m) => m.name === "Wood")!.baseColor!, [0.5, 0, 0, 1]);

    r = await engine.edit(id, [{ op: "scale", factor: 2 }], "2배");
    close(r.stats.bbox.min, [-1, -1, -1]);
    close(r.stats.bbox.max, [5, 1, 1]);

    r = await engine.edit(id, [{ op: "rotate", axis: "y", degrees: 90 }], "회전");
    // x extent [-1,5] → z extent [-5,1] after +90° about Y.
    close(r.stats.bbox.min, [-1, -1, -5]);
    close(r.stats.bbox.max, [1, 1, 1]);

    r = await engine.edit(id, [{ op: "fitSize", size: 1 }, { op: "groundCenter" }], "크기 맞춤");
    const { min, max } = r.stats.bbox;
    expect(Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2])).toBeCloseTo(1);
    expect(min[1]).toBeCloseTo(0);
    expect((min[0] + max[0]) / 2).toBeCloseTo(0);
    expect((min[2] + max[2]) / 2).toBeCloseTo(0);

    r = await engine.edit(id, [{ op: "renameMesh", target: "lid", name: "Top" }], "이름");
    expect(r.stats.meshes.map((m) => m.name)).toEqual(["Box", "Top"]);

    r = await engine.edit(id, [{ op: "simplify", ratio: 0.5 }], "단순화");
    expect(r.stats.triangles).toBeGreaterThan(0);
    expect(r.stats.triangles).toBeLessThanOrEqual(24);

    r = await engine.edit(id, [{ op: "removeMesh", target: "Top" }], "뚜껑 제거");
    expect(r.stats.meshes.map((m) => m.name)).toEqual(["Box"]);
    expect(r.stats.materials.map((m) => m.name)).toEqual(["Wood"]);

    r = await engine.edit(id, [{ op: "turntable", seconds: 4 }], "회전 애니메이션");
    expect(r.stats.animations).toEqual(["turntable"]);
    // Re-adding replaces rather than stacks.
    r = await engine.edit(id, [{ op: "turntable", seconds: 8 }], "회전 애니메이션 2");
    expect(r.stats.animations).toEqual(["turntable"]);

    const beforeOpt = r.stats.bbox;
    r = await engine.edit(id, [{ op: "optimize" }], "최적화");
    expect(new TextDecoder().decode(await engine.read(id))).toContain("EXT_meshopt_compression");
    close(r.stats.bbox.min, beforeOpt.min, 1e-2);
    close(r.stats.bbox.max, beforeOpt.max, 1e-2);

    // Edits keep working on a compressed version.
    r = await engine.edit(id, [{ op: "scale", factor: 2 }], "다시 2배");
    expect(r.stats.bbox.max[1] - r.stats.bbox.min[1]).toBeCloseTo((beforeOpt.max[1] - beforeOpt.min[1]) * 2, 1);
    const last = r.manifest.current;
    expect(r.manifest.versions.at(-1)!.ops).toEqual([{ op: "scale", factor: 2 }]);

    const reverted = await engine.revert(id, 1);
    expect(reverted.current).toBe(1);
    expect(reverted.versions).toHaveLength(last);
    expect(Buffer.from(await engine.read(id)).equals(Buffer.from(glb))).toBe(true);
    expect((await engine.stats(id, last)).animations).toEqual(["turntable"]);
    await expect(engine.revert(id, 999)).rejects.toThrow(/v999/);

    // Export: web compresses, game doesn't, raw copies.
    await engine.revert(id, last);
    const web = await engine.exportTo(id, path.join(root, "out", "chest-web.glb"), "web");
    const webBytes = readFileSync(web.path);
    expect(web.bytes).toBe(webBytes.byteLength);
    expect(webBytes.toString("latin1")).toContain("EXT_meshopt_compression");

    const game = await engine.exportTo(id, path.join(root, "out", "chest-game"), "game");
    expect(game.path.endsWith("chest-game.glb")).toBe(true);
    const gameBytes = readFileSync(game.path);
    expect(gameBytes.toString("latin1")).not.toContain("EXT_meshopt_compression");
    const gameDoc = await new NodeIO().readBinary(new Uint8Array(gameBytes));
    expect(gameDoc.getRoot().listMeshes()).toHaveLength(1);

    const raw = await engine.exportTo(id, path.join(root, "out", "chest-raw.glb"), "raw");
    expect(raw.bytes).toBe((await engine.read(id)).byteLength);
  });

  it("saves nothing when an op fails and lists existing names", async () => {
    const { id } = await engine.create({ title: "fail", glb, source: "import", label: "v1" });
    await expect(
      engine.edit(id, [{ op: "scale", factor: 3 }, { op: "removeMesh", target: "nope" }], "x"),
    ).rejects.toThrow(/op 2 \(removeMesh\).*Box.*Lid/);
    await expect(engine.edit(id, [{ op: "material", target: "glass", roughness: 1 }], "x")).rejects.toThrow(/Wood, Metal/);
    const m = await engine.manifest(id);
    expect(m.current).toBe(1);
    expect(m.versions).toHaveLength(1);
    expect(existsSync(path.join(root, "models", id, "v2.glb"))).toBe(false);
  });

  it("rejects bad ids, missing models, bad targets and bad input", async () => {
    for (const bad of ["../escape", "a/b", "..", "", "UPPER", "a\\b"]) {
      await expect(engine.manifest(bad)).rejects.toThrow(/잘못된 모델 id/);
    }
    await expect(engine.read("../../etc")).rejects.toThrow(/잘못된 모델 id/);
    await expect(engine.manifest("missing-00000000")).rejects.toThrow(/찾을 수 없음/);
    const { id } = await engine.create({ title: "x", glb, source: "import", label: "v1" });
    await expect(engine.exportTo(id, path.join(root, "out", "x.glb"), "fbx" as never)).rejects.toThrow(/export target/);
    await expect(engine.create({ title: "bad", glb: new Uint8Array([1, 2, 3]), source: "import", label: "v1" })).rejects.toThrow(/GLB/);
    await expect(engine.importFile(path.join(root, "model.obj"))).rejects.toThrow(/지원하지 않는 형식/);
  });

  it("refuses Draco-compressed input", async () => {
    const json = new TextEncoder().encode(JSON.stringify({ asset: { version: "2.0" }, extensionsUsed: ["KHR_draco_mesh_compression"] }).padEnd(80, " "));
    const out = new Uint8Array(20 + json.byteLength);
    const v = new DataView(out.buffer);
    v.setUint32(0, 0x46546c67, true);
    v.setUint32(4, 2, true);
    v.setUint32(8, out.byteLength, true);
    v.setUint32(12, json.byteLength, true);
    v.setUint32(16, 0x4e4f534a, true);
    out.set(json, 20);
    await expect(engine.create({ title: "d", glb: out, source: "import", label: "v1" })).rejects.toThrow("Draco 압축 모델은 아직 지원하지 않음");
  });

  it("imports .glb and .gltf files", async () => {
    const dir = path.join(root, "src");
    mkdirSync(dir, { recursive: true });
    const io = new NodeIO();
    await io.write(path.join(dir, "cube.gltf"), cubeDoc());
    const g = await engine.importFile(path.join(dir, "cube.gltf"));
    expect(g.title).toBe("cube");
    expect(g.versions[0]!.source).toBe("import");
    expect((await engine.stats(g.id)).triangles).toBe(24);
    expect(new TextDecoder().decode((await engine.read(g.id)).subarray(0, 4))).toBe("glTF");

    await io.write(path.join(dir, "crate.glb"), cubeDoc());
    const b = await engine.importFile(path.join(dir, "crate.glb"), "Crate");
    expect(b.title).toBe("Crate");
    expect((await engine.stats(b.id)).meshes).toHaveLength(2);
  });
});
