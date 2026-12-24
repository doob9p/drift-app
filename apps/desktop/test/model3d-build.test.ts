import { describe, expect, it } from "vitest";
import { NodeIO, getBounds, type Document, type Node } from "@gltf-transform/core";
import { buildGlb, parseBuildSpec, toLinearColor } from "../electron/model3d-build";
import { MODEL3D_BUILD_LIMITS, type Model3dBuildSpec } from "../src/shared/model3d-types";

function parseOk(raw: unknown): { spec: Model3dBuildSpec; warnings: string[] } {
  const r = parseBuildSpec(raw);
  if ("errors" in r) throw new Error(r.errors.join("\n"));
  return r;
}

function parseErrors(raw: unknown): string[] {
  const r = parseBuildSpec(raw);
  if (!("errors" in r)) throw new Error("expected errors");
  return r.errors;
}

async function build(raw: unknown): Promise<{ doc: Document; triangles: number; instances: number; warnings: string[] }> {
  const { spec } = parseOk(raw);
  const out = await buildGlb(spec);
  const doc = await new NodeIO().readBinary(out.glb);
  return { doc, triangles: out.triangles, instances: out.instances, warnings: out.warnings };
}

const node = (doc: Document, name: string): Node => {
  const n = doc.getRoot().listNodes().find((x) => x.getName() === name);
  if (!n) throw new Error(`no node ${name}`);
  return n;
};

const bounds = (doc: Document, name: string) => getBounds(node(doc, name));

function expectVec(a: ArrayLike<number>, b: number[], digits = 4) {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < b.length; i++) expect(a[i]).toBeCloseTo(b[i], digits);
}

/** Every triangle's winding normal must agree with its stored vertex normals (no inside-out faces). */
function windingAgreesWithNormals(n: Node): boolean {
  const prim = n.getMesh()!.listPrimitives()[0];
  const pos = prim.getAttribute("POSITION")!.getArray()!;
  const nrm = prim.getAttribute("NORMAL")!.getArray()!;
  const idx = prim.getIndices()!.getArray()!;
  let bad = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
    const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
    const vx = pos[c * 3] - pos[a * 3], vy = pos[c * 3 + 1] - pos[a * 3 + 1], vz = pos[c * 3 + 2] - pos[a * 3 + 2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    if (Math.hypot(fx, fy, fz) < 1e-12) continue;
    const nx = nrm[a * 3] + nrm[b * 3] + nrm[c * 3];
    const ny = nrm[a * 3 + 1] + nrm[b * 3 + 1] + nrm[c * 3 + 1];
    const nz = nrm[a * 3 + 2] + nrm[b * 3 + 2] + nrm[c * 3 + 2];
    if (fx * nx + fy * ny + fz * nz <= 0) bad++;
  }
  return bad === 0;
}

const MATS = { wood: { color: "#8b5a2b", roughness: 0.8 }, metal: { color: [0.5, 0.5, 0.5], metallic: 1 } };

describe("toLinearColor", () => {
  it("converts sRGB hex to linear", () => {
    expect(toLinearColor("#ffffff")).toEqual([1, 1, 1]);
    expect(toLinearColor("#000000")).toEqual([0, 0, 0]);
    const g = toLinearColor("#808080")!;
    for (const c of g) expect(c).toBeCloseTo(0.216, 3);
    expect(toLinearColor("#fff")).toEqual([1, 1, 1]);
  });
  it("clamps linear arrays and rejects junk", () => {
    expect(toLinearColor([2, -1, 0.5])).toEqual([1, 0, 0.5]);
    expect(toLinearColor("red")).toBeNull();
    expect(toLinearColor("#12345")).toBeNull();
    expect(toLinearColor([1, 2])).toBeNull();
    expect(toLinearColor([1, Number.NaN, 0])).toBeNull();
    expect(toLinearColor(null)).toBeNull();
  });
});

describe("buildGlb: every shape", () => {
  it("builds all shapes, keeps names, shares materials", async () => {
    const parts = [
      { name: "box", shape: "box", size: [2, 1, 1], pos: [0, 0.5, 0], material: "wood" },
      { name: "rbox", shape: "box", size: [1, 1, 1], radius: 0.9, material: "wood", pos: [5, 0, 0] },
      { name: "cyl", shape: "cylinder", radius: 0.5, height: 2, material: "metal" },
      { name: "cone", shape: "cone", radius: 0.5, height: 1, material: "metal" },
      { name: "sphere", shape: "sphere", radius: 1, material: "metal" },
      { name: "dome", shape: "sphere", radius: 1, hemisphere: true, material: "metal" },
      { name: "torus", shape: "torus", radius: 1, tube: 0.1, material: "metal" },
      { name: "capsule", shape: "capsule", radius: 0.25, length: 1, material: "metal" },
      { name: "vase", shape: "lathe", points: [[0.2, 0], [0.4, 0.5], [0.15, 1]], material: "wood" },
      { name: "plate", shape: "extrude", outline: [[0, 0], [2, 0], [2, 1], [0, 1]], holes: [[[0.5, 0.25], [0.5, 0.75], [1, 0.75], [1, 0.25]]], depth: 0.2, bevel: 0.02, material: "wood" },
      { name: "pipe", shape: "tube", path: [[0, 0, 0], [1, 1, 0], [2, 0, 0]], radius: 0.05, material: "metal" },
    ];
    const { doc, instances, triangles } = await build({ title: "All", materials: MATS, parts });
    const root = doc.getRoot();
    expect(instances).toBe(parts.length);
    expect(triangles).toBeGreaterThan(0);
    expect(root.listNodes().map((n) => n.getName()).sort()).toEqual(parts.map((p) => p.name).sort());
    expect(root.listMeshes().map((m) => m.getName()).sort()).toEqual(parts.map((p) => p.name).sort());
    expect(root.listMaterials().map((m) => m.getName()).sort()).toEqual(["metal", "wood"]);
    expect(root.listScenes()[0].getName()).toBe("All");
    // shared material object
    const matOf = (n: string) => node(doc, n).getMesh()!.listPrimitives()[0].getMaterial();
    expect(matOf("box")).toBe(matOf("vase"));
    expect(matOf("cyl")).toBe(matOf("pipe"));
    // Uint16 indices for small meshes
    expect(node(doc, "box").getMesh()!.listPrimitives()[0].getIndices()!.getArray()).toBeInstanceOf(Uint16Array);
    for (const n of root.listNodes()) expect(windingAgreesWithNormals(n), n.getName()).toBe(true);

    // bounds match pos/size
    expect(bounds(doc, "box")).toEqual({ min: [-1, 0, -0.5], max: [1, 1, 0.5] });
    const rb = bounds(doc, "rbox");
    expectVec(rb.min, [4.5, -0.5, -0.5], 3);
    expectVec(rb.max, [5.5, 0.5, 0.5], 3);
    const cyl = bounds(doc, "cyl");
    expectVec(cyl.min, [-0.5, -1, -0.5]);
    expectVec(cyl.max, [0.5, 1, 0.5]);
    const dome = bounds(doc, "dome");
    expectVec(dome.min, [-1, 0, -1]);
    expectVec(dome.max, [1, 1, 1]);
    const torus = bounds(doc, "torus");
    expectVec(torus.min, [-1.1, -1.1, -0.1], 3);
    expectVec(torus.max, [1.1, 1.1, 0.1], 3);
    const cap = bounds(doc, "capsule");
    expectVec(cap.min, [-0.25, -0.75, -0.25], 3);
    expectVec(cap.max, [0.25, 0.75, 0.25], 3);
    const vase = bounds(doc, "vase");
    expectVec([vase.min[1], vase.max[1]], [0, 1]);
    expect(vase.max[0]).toBeCloseTo(0.4, 2);
    // extrude: origin-anchored, z in [0, depth], outline not grown by the bevel
    const plate = bounds(doc, "plate");
    expectVec(plate.min, [0, 0, 0]);
    expectVec(plate.max, [2, 1, 0.2]);
    const pipe = bounds(doc, "pipe");
    // open ends are tilted (the curve leaves at 45°), so they reach between 0 and radius past the end points
    expect(pipe.min[0]).toBeGreaterThanOrEqual(-0.05 - 1e-6);
    expect(pipe.min[0]).toBeLessThan(0);
    expect(pipe.max[0]).toBeGreaterThan(2);
    expect(pipe.max[0]).toBeLessThanOrEqual(2.05 + 1e-6);
    expect(pipe.max[1]).toBeCloseTo(1.05, 1);
  });

  it("writes material factors", async () => {
    const { doc, warnings } = await build({
      materials: {
        glass: { color: "#ffffff", opacity: 0.4 },
        lamp: { color: "#000000", emissive: [1, 0.5, 0], emissiveStrength: 4 },
        unused: { color: "#ff0000" },
      },
      parts: [
        { name: "pane", shape: "box", size: [1, 1, 0.01], material: "glass" },
        { name: "bulb", shape: "sphere", radius: 0.1, material: "lamp" },
      ],
    });
    const mats = Object.fromEntries(doc.getRoot().listMaterials().map((m) => [m.getName(), m]));
    expect(Object.keys(mats).sort()).toEqual(["glass", "lamp"]);
    expect(mats.glass.getBaseColorFactor()).toEqual([1, 1, 1, 0.4]);
    expect(mats.glass.getAlphaMode()).toBe("BLEND");
    expect(mats.glass.getMetallicFactor()).toBe(0);
    expect(mats.glass.getRoughnessFactor()).toBeCloseTo(0.6);
    expect(mats.lamp.getAlphaMode()).toBe("OPAQUE");
    expect(mats.lamp.getEmissiveFactor()).toEqual([1, 1, 0]);
    expect(warnings.some((w) => w.includes("lamp") && w.includes("1로"))).toBe(true);
    expect(warnings.some((w) => w.includes("unused"))).toBe(true);
  });
});

describe("buildGlb: transforms", () => {
  it("applies scale → rot → pos", async () => {
    const { doc } = await build({
      materials: MATS,
      parts: [{ name: "b", shape: "box", size: [1, 1, 1], scale: [2, 1, 1], rot: [0, 0, 90], pos: [0, 3, 0], material: "wood" }],
    });
    // scaled to 2 wide along X, then rotated 90° about Z → 2 tall along Y, then moved up 3
    const b = bounds(doc, "b");
    expectVec(b.min, [-0.5, 2, -0.5]);
    expectVec(b.max, [0.5, 4, 0.5]);
  });

  it("mirror makes symmetric copies with outward normals", async () => {
    const { doc, instances } = await build({
      materials: MATS,
      parts: [{ name: "leg", shape: "box", size: [1, 1, 1], pos: [1, 0, 2], mirror: "xz", material: "wood" }],
    });
    expect(instances).toBe(4);
    expect(doc.getRoot().listNodes().map((n) => n.getName()).sort()).toEqual(["leg", "leg_mx", "leg_mxz", "leg_mz"]);
    const a = bounds(doc, "leg");
    const mx = bounds(doc, "leg_mx");
    expectVec(mx.min, [-a.max[0], a.min[1], a.min[2]]);
    expectVec(mx.max, [-a.min[0], a.max[1], a.max[2]]);
    const mxz = bounds(doc, "leg_mxz");
    expectVec(mxz.min, [-1.5, -0.5, -2.5]);
    expectVec(mxz.max, [-0.5, 0.5, -1.5]);

    // The mirrored box spans x ∈ [-1.5, -0.5]; its +X face (x = -0.5) must point +X, its -X face -X.
    const prim = node(doc, "leg_mx").getMesh()!.listPrimitives()[0];
    const pos = prim.getAttribute("POSITION")!.getArray()!;
    const nrm = prim.getAttribute("NORMAL")!.getArray()!;
    let plusFace = 0;
    let minusFace = 0;
    for (let i = 0; i < pos.length / 3; i++) {
      if (Math.abs(nrm[i * 3]) < 0.99) continue;
      if (Math.abs(pos[i * 3] + 0.5) < 1e-6) {
        expect(nrm[i * 3]).toBeCloseTo(1);
        plusFace++;
      } else if (Math.abs(pos[i * 3] + 1.5) < 1e-6) {
        expect(nrm[i * 3]).toBeCloseTo(-1);
        minusFace++;
      }
    }
    expect(plusFace).toBe(4);
    expect(minusFace).toBe(4);
    for (const n of doc.getRoot().listNodes()) expect(windingAgreesWithNormals(n), n.getName()).toBe(true);
  });

  it("repeat copies count (original included), then mirror", async () => {
    const { doc, instances } = await build({
      materials: MATS,
      parts: [
        { name: "plank", shape: "box", size: [1, 0.1, 0.2], repeat: { count: 5, step: [0, 0, 0.25] }, material: "wood" },
        { name: "rivet", shape: "sphere", radius: 0.01, pos: [0.5, 0, 0], repeat: { count: 3, step: [0, 0.1, 0] }, mirror: "x", material: "metal" },
      ],
    });
    expect(instances).toBe(5 + 6);
    const names = doc.getRoot().listNodes().map((n) => n.getName());
    expect(names.filter((n) => n.startsWith("plank")).sort()).toEqual(["plank", "plank_2", "plank_3", "plank_4", "plank_5"]);
    expect(names.filter((n) => n.startsWith("rivet")).sort()).toEqual(["rivet", "rivet_2", "rivet_2_mx", "rivet_3", "rivet_3_mx", "rivet_mx"]);
    expect(bounds(doc, "plank_5").min[2]).toBeCloseTo(0.9);
    const r3 = bounds(doc, "rivet_3_mx");
    expect((r3.min[0] + r3.max[0]) / 2).toBeCloseTo(-0.5);
    expect((r3.min[1] + r3.max[1]) / 2).toBeCloseTo(0.2);
  });

  it("cylinder arc=180 starts at +Z and sweeps towards +X (x ≥ 0 half)", async () => {
    const { doc } = await build({
      materials: MATS,
      parts: [{ name: "lid", shape: "cylinder", radius: 1, height: 2, arc: 180, material: "wood" }],
    });
    const b = bounds(doc, "lid");
    expectVec(b.min, [0, -1, -1]);
    expectVec(b.max, [1, 1, 1]);
    expect(windingAgreesWithNormals(node(doc, "lid"))).toBe(true);

    const q = await build({
      materials: MATS,
      parts: [{ name: "q", shape: "cylinder", radius: 1, height: 1, arc: 90, material: "wood" }],
    });
    const qb = bounds(q.doc, "q");
    expectVec(qb.min, [0, -0.5, 0]);
    expectVec(qb.max, [1, 0.5, 1]);
  });

  it("groups become parent nodes", async () => {
    const { doc } = await build({
      materials: MATS,
      parts: [
        { name: "base", shape: "box", size: [1, 1, 1], material: "wood" },
        { name: "lidTop", shape: "box", size: [1, 0.1, 1], pos: [0, 0.55, 0], group: "lid", material: "wood" },
        { name: "hinge", shape: "cylinder", radius: 0.02, height: 0.2, pos: [0.3, 0.5, -0.5], mirror: "x", group: "lid", material: "metal" },
      ],
    });
    const lid = node(doc, "lid");
    expect(lid.getMesh()).toBeNull();
    expect(lid.listChildren().map((n) => n.getName()).sort()).toEqual(["hinge", "hinge_mx", "lidTop"]);
    expect(doc.getRoot().listScenes()[0].listChildren().map((n) => n.getName()).sort()).toEqual(["base", "lid"]);
  });
});

describe("parseBuildSpec", () => {
  it("normalizes and warns on unknown fields", () => {
    const { spec, warnings } = parseOk({
      title: "Chair",
      color: "blue",
      materials: { wood: { color: "#ffffff", shiny: true } },
      parts: [{ name: "a", shape: "cylinder", radius: 0.5, height: 1, material: "wood", wobble: 3 }],
    });
    expect(spec.materials.wood.color).toEqual([1, 1, 1]);
    expect(spec.parts[0]).toMatchObject({ shape: "cylinder", radiusTop: 0.5, radiusBottom: 0.5 });
    expect(spec.parts[0]).not.toHaveProperty("wobble");
    expect(warnings).toHaveLength(3);
    expect(warnings.join("\n")).toMatch(/parts\[0\]\(a\)\.wobble/);
  });

  it("reports errors with paths", () => {
    const errors = parseErrors({
      materials: MATS,
      parts: [
        { name: "a", shape: "box", size: [1, 1, 1], material: "wood" },
        { name: "a", shape: "box", size: [1, 1, 1], material: "wood" },
        { name: "b", shape: "box", size: [1, 1, 1], material: "gold" },
        { name: "c", shape: "box", size: [1, -1, 1], material: "wood" },
        { name: "d", shape: "pyramid", material: "wood" },
        { name: "e", shape: "cylinder", radius: 1, height: 1, segments: 999, material: "wood" },
        { name: "f", shape: "sphere", radius: 1, pos: [0, Number.NaN, 0], material: "wood" },
      ],
    });
    const all = errors.join("\n");
    expect(all).toMatch(/parts\[1\]\.name: .*중복/);
    expect(all).toMatch(/parts\[2\]\(b\)\.material: .*"gold".*wood, metal/);
    expect(all).toMatch(/parts\[3\]\(c\)\.size: 3개의 양수가 필요/);
    expect(all).toMatch(/parts\[4\]\(d\)\.shape: .*"pyramid".*box, cylinder, cone, sphere, torus, capsule, lathe, extrude, tube/);
    expect(all).toMatch(/parts\[5\]\(e\)\.segments: .*128.*한계 초과/);
    expect(all).toMatch(/parts\[6\]\(f\)\.pos/);
  });

  it("enforces limits", () => {
    const tooMany = parseErrors({
      materials: MATS,
      parts: Array.from({ length: MODEL3D_BUILD_LIMITS.maxParts + 1 }, (_, i) => ({ name: `p${i}`, shape: "box", size: [1, 1, 1], material: "wood" })),
    });
    expect(tooMany[0]).toMatch(/^parts: .*400.*한계 초과/);

    const instances = parseErrors({
      materials: MATS,
      parts: [{ name: "r", shape: "box", size: [1, 1, 1], material: "wood", repeat: { count: 300, step: [1, 0, 0] }, mirror: "xyz" }],
    });
    expect(instances[0]).toMatch(/인스턴스 2400개.*2000/);

    expect(parseErrors({ materials: MATS, parts: [{ name: "big", shape: "box", size: [2000, 1, 1], material: "wood" }] })[0]).toMatch(
      /parts\[0\]\(big\)\.size/,
    );
    const pts = Array.from({ length: MODEL3D_BUILD_LIMITS.maxPoints + 1 }, (_, i) => [0.1, i * 0.01]);
    expect(parseErrors({ materials: MATS, parts: [{ name: "l", shape: "lathe", points: pts, material: "wood" }] })[0]).toMatch(
      /parts\[0\]\(l\)\.points: .*512.*한계 초과/,
    );
  });

  it("rejects expanded-name collisions and caps the error list at 20", () => {
    const clash = parseErrors({
      materials: MATS,
      parts: [
        { name: "leg", shape: "box", size: [1, 1, 1], mirror: "x", material: "wood" },
        { name: "leg_mx", shape: "box", size: [1, 1, 1], material: "wood" },
      ],
    });
    expect(clash.join("\n")).toMatch(/leg_mx/);

    const many = parseErrors({
      materials: MATS,
      parts: Array.from({ length: 50 }, (_, i) => ({ name: `p${i}`, shape: "box", size: [-1, 1, 1], material: "wood" })),
    });
    expect(many).toHaveLength(20);
    expect(many[19]).toMatch(/그 외/);
  });

  it("rejects non-objects and missing sections", () => {
    expect(parseErrors(null)).toHaveLength(1);
    const e = parseErrors({ materials: {}, parts: [] }).join("\n");
    expect(e).toMatch(/^materials:/m);
    expect(e).toMatch(/^parts:/m);
  });
});

describe("buildGlb: triangle limit", () => {
  it("throws when maxTriangles is exceeded", async () => {
    const { spec } = parseOk({
      materials: MATS,
      parts: [{ name: "s", shape: "sphere", radius: 1, segments: 128, repeat: { count: 40, step: [3, 0, 0] }, material: "wood" }],
    });
    await expect(buildGlb(spec)).rejects.toThrow(/삼각형.*500000/);
  });
});
