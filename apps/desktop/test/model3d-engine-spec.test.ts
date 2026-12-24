import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import { afterEach, describe, expect, it } from "vitest";
import { createModel3dEngine } from "../electron/model3d-engine";

async function cubeGlb(size = 1): Promise<Uint8Array> {
  const doc = new Document();
  const buf = doc.createBuffer();
  const s = size / 2;
  const pos = new Float32Array([-s, 0, -s, s, 0, -s, s, size, s]);
  const prim = doc
    .createPrimitive()
    .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(pos).setBuffer(buf))
    .setMaterial(doc.createMaterial("M"));
  doc.createScene().addChild(doc.createNode("Part").setMesh(doc.createMesh("Part").addPrimitive(prim)));
  return new NodeIO().writeBinary(doc);
}

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("model3d engine: build specs", () => {
  it("keeps the spec per version and forgets it after model3d_edit", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "m3d-spec-"));
    dirs.push(root);
    const engine = createModel3dEngine(root);
    const spec1 = { materials: { M: { color: "#ffffff" } }, parts: [{ name: "A" }] };
    const m = await engine.create({ title: "Chair", glb: await cubeGlb(), source: "build", label: "v1", spec: spec1 });
    expect(await engine.readSpec(m.id)).toEqual(spec1);

    const spec2 = { ...spec1, parts: [{ name: "A" }, { name: "B" }] };
    const r = await engine.addVersion(m.id, { glb: await cubeGlb(2), label: "bigger", source: "build", spec: spec2 });
    expect(r.manifest.current).toBe(2);
    expect(r.manifest.versions.at(-1)).toMatchObject({ n: 2, source: "build", label: "bigger" });
    expect(r.stats.bbox.max[1]).toBeCloseTo(2);
    expect(await engine.readSpec(m.id)).toEqual(spec2);
    expect(await engine.readSpec(m.id, 1)).toEqual(spec1);

    await engine.edit(m.id, [{ op: "scale", factor: 2 }], "scaled");
    expect(await engine.readSpec(m.id)).toBeNull();

    await engine.revert(m.id, 1);
    expect(await engine.readSpec(m.id)).toEqual(spec1);
  });

  it("rejects bad bytes in addVersion without adding a version", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "m3d-spec-"));
    dirs.push(root);
    const engine = createModel3dEngine(root);
    const m = await engine.create({ title: "X", glb: await cubeGlb(), source: "import", label: "v1" });
    await expect(engine.addVersion(m.id, { glb: new Uint8Array([1, 2, 3]), label: "bad", source: "build" })).rejects.toThrow();
    expect((await engine.manifest(m.id)).versions).toHaveLength(1);
    expect(await engine.readSpec(m.id)).toBeNull();
  });
});
