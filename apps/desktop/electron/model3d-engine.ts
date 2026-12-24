/**
 * 3D model card engine (main process, no Electron imports).
 *
 * Each model lives in `<rootDir>/<id>/` as `model.json` + `v<n>.glb`. Edits
 * (`Model3dOp`) are applied with glTF-Transform and always produce a new
 * version; nothing is deleted, so revert just moves `current`. Exports write
 * web (meshopt-compressed) or game (uncompressed) GLBs. No Blender needed.
 */
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile, copyFile } from "node:fs/promises";
import path from "node:path";
import {
  AnimationChannel,
  Document,
  Logger,
  NodeIO,
  getBounds,
  type Material,
  type Mesh,
  type Node,
  type Scene,
  type mat4,
} from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { clearNodeTransform, dedup, dequantize, getGLPrimitiveCount, meshopt, prune, simplify, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import type { Model3dExportTarget, Model3dManifest, Model3dOp, Model3dStats } from "../src/shared/model3d-types";

const DRACO = "KHR_draco_mesh_compression";
const DRACO_ERROR = "Draco 압축 모델은 아직 지원하지 않음";
const ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;

// ---------------------------------------------------------------- IO

let ioPromise: Promise<NodeIO> | null = null;

function getIO(): Promise<NodeIO> {
  if (!ioPromise) {
    ioPromise = (async () => {
      await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
      return new NodeIO()
        .setLogger(new Logger(Logger.Verbosity.ERROR))
        .registerExtensions(ALL_EXTENSIONS)
        .registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
    })();
  }
  return ioPromise;
}

function glbJson(glb: Uint8Array): Record<string, unknown> | null {
  if (glb.byteLength < 20) return null;
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) return null; // "glTF"
  const len = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a || 20 + len > glb.byteLength) return null; // "JSON"
  try {
    return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + len)));
  } catch {
    return null;
  }
}

function assertNoDraco(json: Record<string, unknown> | null): void {
  const used = (json?.extensionsUsed ?? []) as unknown[];
  const req = (json?.extensionsRequired ?? []) as unknown[];
  if (used.includes(DRACO) || req.includes(DRACO)) throw new Error(DRACO_ERROR);
}

async function readDoc(glb: Uint8Array): Promise<Document> {
  const json = glbJson(glb);
  if (!json) throw new Error("올바른 GLB 파일이 아님");
  assertNoDraco(json);
  const doc = await (await getIO()).readBinary(glb);
  doc.setLogger(new Logger(Logger.Verbosity.ERROR));
  return doc;
}

async function writeDoc(doc: Document): Promise<Uint8Array> {
  return (await getIO()).writeBinary(doc);
}

// ---------------------------------------------------------------- math (column-major mat4)

function mul(a: mat4, b: mat4): mat4 {
  const o = new Array(16).fill(0) as mat4;
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  }
  return o;
}

function scaleMat(f: number): mat4 {
  return [f, 0, 0, 0, 0, f, 0, 0, 0, 0, f, 0, 0, 0, 0, 1];
}

function translateMat(x: number, y: number, z: number): mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

function rotateMat(axis: "x" | "y" | "z", degrees: number): mat4 {
  const t = (degrees * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  if (axis === "x") return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
  if (axis === "y") return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

// ---------------------------------------------------------------- document helpers

const TRS = ["translation", "rotation", "scale"];
const TRIANGLE_MODES = new Set([4, 5, 6]);

function mainScene(doc: Document): Scene | null {
  const root = doc.getRoot();
  return root.getDefaultScene() ?? root.listScenes()[0] ?? null;
}

function sceneBounds(doc: Document): Model3dStats["bbox"] {
  const scene = mainScene(doc);
  if (!scene) return { min: [0, 0, 0], max: [0, 0, 0] };
  const { min, max } = getBounds(scene);
  if (![...min, ...max].every(Number.isFinite)) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min: [min[0], min[1], min[2]], max: [max[0], max[1], max[2]] };
}

function isAnimated(node: Node): boolean {
  return node.listParents().some((p) => p instanceof AnimationChannel && TRS.includes(p.getTargetPath() ?? ""));
}

function meshNodes(mesh: Mesh): Node[] {
  return mesh.listParents().filter((p): p is Node => p.propertyType === "Node");
}

function meshName(mesh: Mesh, index: number): string {
  return mesh.getName() || meshNodes(mesh).find((n) => n.getName())?.getName() || `mesh${index}`;
}

function materialName(mat: Material, index: number): string {
  return mat.getName() || `material${index}`;
}

function eq(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function hasExtension(doc: Document, name: string): boolean {
  return doc.getRoot().listExtensionsUsed().some((e) => e.extensionName === name);
}

/** Geometry can be baked when no node state would be lost by moving it into vertices. */
function canBake(doc: Document): boolean {
  const root = doc.getRoot();
  if (root.listAnimations().length || root.listSkins().length) return false;
  if (hasExtension(doc, "KHR_mesh_quantization") || hasExtension(doc, "EXT_mesh_gpu_instancing")) return false;
  if (hasExtension(doc, "KHR_lights_punctual")) return false;
  return !root.listNodes().some((n) => n.getCamera());
}

function bakeNode(node: Node, seen: Set<Mesh>): void {
  const mesh = node.getMesh();
  if (mesh) {
    // A mesh shared by several nodes would otherwise be transformed once per node.
    if (seen.has(mesh) || meshNodes(mesh).length > 1) node.setMesh(mesh.clone());
    seen.add(node.getMesh()!);
  }
  clearNodeTransform(node);
  for (const child of node.listChildren()) bakeNode(child, seen);
}

/** Applies `m` in world space to every scene, baking into vertices when safe. */
function applyRootMatrix(doc: Document, m: mat4): void {
  const root = doc.getRoot();
  for (const scene of root.listScenes()) {
    for (const node of scene.listChildren()) {
      if (isAnimated(node)) {
        // Animated TRS would override a premultiplied matrix; wrap it instead.
        const wrap = doc.createNode(`${node.getName() || "node"}_xf`).setMatrix(m);
        scene.removeChild(node);
        wrap.addChild(node);
        scene.addChild(wrap);
      } else {
        node.setMatrix(mul(m, node.getMatrix()));
      }
    }
  }
  if (canBake(doc)) {
    const seen = new Set<Mesh>();
    for (const scene of root.listScenes()) for (const node of scene.listChildren()) bakeNode(node, seen);
  }
}

function targetMaterials(doc: Document, target: string | undefined): Material[] {
  const root = doc.getRoot();
  const mats = root.listMaterials();
  if (!target) {
    if (!mats.length) throw new Error("모델에 머티리얼이 없음");
    return mats;
  }
  const hit = new Set(mats.filter((m, i) => eq(materialName(m, i), target)));
  root.listMeshes().forEach((mesh, i) => {
    if (!eq(meshName(mesh, i), target)) return;
    for (const prim of mesh.listPrimitives()) {
      const mat = prim.getMaterial();
      if (mat) hit.add(mat);
    }
  });
  if (!hit.size) {
    const names = [
      ...mats.map((m, i) => materialName(m, i)),
      ...root.listMeshes().map((m, i) => meshName(m, i)),
    ];
    throw new Error(`"${target}"와 일치하는 머티리얼/메시가 없음. 있는 이름: ${[...new Set(names)].join(", ") || "(없음)"}`);
  }
  return [...hit];
}

function meshTargets(doc: Document, target: string): { meshes: Mesh[]; nodes: Node[] } {
  const root = doc.getRoot();
  const meshes = root.listMeshes().filter((m, i) => eq(meshName(m, i), target));
  const nodes = root.listNodes().filter((n) => n.getName() && eq(n.getName(), target));
  if (!meshes.length && !nodes.length) {
    const names = [...root.listMeshes().map((m, i) => meshName(m, i)), ...root.listNodes().map((n) => n.getName()).filter(Boolean)];
    throw new Error(`"${target}"와 일치하는 메시/노드가 없음. 있는 이름: ${[...new Set(names)].join(", ") || "(없음)"}`);
  }
  return { meshes, nodes };
}

function addTurntable(doc: Document, seconds: number): void {
  const root = doc.getRoot();
  const scene = mainScene(doc) ?? root.listScenes()[0];
  if (!scene) throw new Error("모델에 씬이 없음");
  // Replace an earlier turntable instead of stacking spins.
  let spin: Node | undefined;
  for (const anim of root.listAnimations()) {
    if (anim.getName() !== "turntable") continue;
    spin = anim.listChannels()[0]?.getTargetNode() ?? undefined;
    for (const s of anim.listSamplers()) {
      s.getInput()?.dispose();
      s.getOutput()?.dispose();
    }
    anim.dispose();
  }
  if (!spin || !scene.listChildren().includes(spin)) {
    spin = doc.createNode("turntable");
    for (const child of scene.listChildren()) {
      scene.removeChild(child);
      spin.addChild(child);
    }
    scene.addChild(spin);
  }
  const buffer = root.listBuffers()[0] ?? doc.createBuffer();
  const times: number[] = [];
  const quats: number[] = [];
  for (let k = 0; k <= 4; k++) {
    const half = (k * Math.PI) / 4; // (k * 90°) / 2
    times.push((seconds * k) / 4);
    quats.push(0, Math.sin(half), 0, Math.cos(half));
  }
  const input = doc.createAccessor("turntable_t").setType("SCALAR").setArray(new Float32Array(times)).setBuffer(buffer);
  const output = doc.createAccessor("turntable_q").setType("VEC4").setArray(new Float32Array(quats)).setBuffer(buffer);
  const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation("LINEAR");
  const channel = doc.createAnimationChannel().setTargetNode(spin).setTargetPath("rotation").setSampler(sampler);
  doc.createAnimation("turntable").addSampler(sampler).addChannel(channel);
}

async function applyOp(doc: Document, op: Model3dOp): Promise<void> {
  switch (op.op) {
    case "material": {
      for (const mat of targetMaterials(doc, op.target)) {
        if (op.baseColor) mat.setBaseColorFactor([...op.baseColor]);
        if (op.metallic !== undefined) mat.setMetallicFactor(op.metallic);
        if (op.roughness !== undefined) mat.setRoughnessFactor(op.roughness);
        if (op.emissive) mat.setEmissiveFactor([...op.emissive]);
      }
      return;
    }
    case "tint": {
      for (const mat of targetMaterials(doc, op.target)) {
        const [r, g, b, a] = mat.getBaseColorFactor();
        mat.setBaseColorFactor([r * op.color[0], g * op.color[1], b * op.color[2], a]);
      }
      return;
    }
    case "scale":
      if (!(op.factor > 0)) throw new Error("scale factor는 0보다 커야 함");
      return applyRootMatrix(doc, scaleMat(op.factor));
    case "rotate":
      return applyRootMatrix(doc, rotateMat(op.axis, op.degrees));
    case "fitSize": {
      const { min, max } = sceneBounds(doc);
      const side = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
      if (!(side > 0)) throw new Error("모델 크기가 0이라 fitSize를 적용할 수 없음");
      if (!(op.size > 0)) throw new Error("fitSize size는 0보다 커야 함");
      return applyRootMatrix(doc, scaleMat(op.size / side));
    }
    case "groundCenter": {
      const { min, max } = sceneBounds(doc);
      return applyRootMatrix(doc, translateMat(-(min[0] + max[0]) / 2, -min[1], -(min[2] + max[2]) / 2));
    }
    case "removeMesh": {
      const { meshes, nodes } = meshTargets(doc, op.target);
      for (const node of nodes) node.dispose();
      for (const mesh of meshes) mesh.dispose();
      await doc.transform(prune());
      return;
    }
    case "renameMesh": {
      const { meshes, nodes } = meshTargets(doc, op.target);
      for (const mesh of meshes) {
        mesh.setName(op.name);
        for (const n of meshNodes(mesh)) if (!n.getName() || eq(n.getName(), op.target)) n.setName(op.name);
      }
      for (const node of nodes) {
        node.setName(op.name);
        const mesh = node.getMesh();
        if (mesh && (!mesh.getName() || eq(mesh.getName(), op.target))) mesh.setName(op.name);
      }
      return;
    }
    case "simplify": {
      const ratio = Math.min(1, Math.max(0.01, op.ratio));
      await MeshoptSimplifier.ready;
      await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio, error: op.error ?? 0.001 }));
      return;
    }
    case "optimize": {
      await doc.transform(dedup(), prune(), weld());
      if (op.compress !== "none") {
        await MeshoptEncoder.ready;
        await doc.transform(meshopt({ encoder: MeshoptEncoder, level: "medium" }));
      }
      return;
    }
    case "turntable":
      if (!(op.seconds > 0)) throw new Error("turntable seconds는 0보다 커야 함");
      return addTurntable(doc, op.seconds);
    default:
      throw new Error(`알 수 없는 op: ${String((op as { op?: unknown }).op)}`);
  }
}

function computeStats(doc: Document, fileBytes: number): Model3dStats {
  const root = doc.getRoot();
  const mats = root.listMaterials();
  const matName = new Map(mats.map((m, i) => [m, materialName(m, i)]));
  let total = 0;
  const meshes = root.listMeshes().map((mesh, i) => {
    let triangles = 0;
    let material: string | undefined;
    for (const prim of mesh.listPrimitives()) {
      if (TRIANGLE_MODES.has(prim.getMode())) triangles += getGLPrimitiveCount(prim);
      const mat = prim.getMaterial();
      if (!material && mat) material = matName.get(mat);
    }
    total += triangles;
    return { name: meshName(mesh, i), triangles, ...(material ? { material } : {}) };
  });
  const materials = mats.map((m, i) => {
    const bc = m.getBaseColorFactor();
    const em = m.getEmissiveFactor();
    return {
      name: materialName(m, i),
      baseColor: [bc[0], bc[1], bc[2], bc[3]] as [number, number, number, number],
      metallic: m.getMetallicFactor(),
      roughness: m.getRoughnessFactor(),
      emissive: [em[0], em[1], em[2]] as [number, number, number],
      hasBaseColorTexture: !!m.getBaseColorTexture(),
    };
  });
  const textures = root.listTextures().map((t, i) => {
    let size: [number, number] | null = null;
    try {
      size = t.getSize(); // parsed from PNG/JPEG/WebP headers
    } catch {
      size = null;
    }
    return {
      name: t.getName() || t.getURI() || `texture${i}`,
      mimeType: t.getMimeType(),
      ...(size ? { width: size[0], height: size[1] } : {}),
      bytes: t.getImage()?.byteLength ?? 0,
    };
  });
  return {
    meshes,
    materials,
    textures,
    animations: root.listAnimations().map((a, i) => a.getName() || `animation${i}`),
    triangles: total,
    bbox: sceneBounds(doc),
    fileBytes,
  };
}

function slugify(title: string): string {
  const s = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
  return s || "model";
}

function versionFile(n: number): string {
  if (!Number.isInteger(n) || n < 1) throw new Error(`잘못된 버전: ${n}`);
  return `v${n}.glb`;
}

/** `v<n>.build.json`: the model3d_build spec of that version. */
function specFile(n: number): string {
  if (!Number.isInteger(n) || n < 1) throw new Error(`잘못된 버전: ${n}`);
  return `v${n}.build.json`;
}

// ---------------------------------------------------------------- engine

export function createModel3dEngine(rootDir: string) {
  const locks = new Map<string, Promise<unknown>>();

  function dirOf(id: string): string {
    if (typeof id !== "string" || !ID_RE.test(id) || id.includes("..") || id.includes("/") || id.includes("\\")) {
      throw new Error(`잘못된 모델 id: ${String(id)}`);
    }
    return path.join(rootDir, id);
  }

  /** Serializes mutations per model so concurrent edits can't clobber model.json. */
  function locked<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = locks.get(id) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    locks.set(id, next);
    void next.finally(() => {
      if (locks.get(id) === next) locks.delete(id);
    }).catch(() => undefined);
    return next;
  }

  async function writeManifest(m: Model3dManifest): Promise<void> {
    const file = path.join(dirOf(m.id), "model.json");
    const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
    await writeFile(tmp, JSON.stringify(m, null, 2));
    await rename(tmp, file);
  }

  async function manifest(id: string): Promise<Model3dManifest> {
    const file = path.join(dirOf(id), "model.json");
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch {
      throw new Error(`모델을 찾을 수 없음: ${id}`);
    }
    return JSON.parse(raw) as Model3dManifest;
  }

  async function read(id: string, n?: number): Promise<Uint8Array> {
    const m = await manifest(id);
    const v = n ?? m.current;
    if (!m.versions.some((x) => x.n === v)) throw new Error(`버전 v${v}이 없음 (${m.versions.map((x) => `v${x.n}`).join(", ")})`);
    return new Uint8Array(await readFile(path.join(dirOf(id), versionFile(v))));
  }

  async function stats(id: string, n?: number): Promise<Model3dStats> {
    const glb = await read(id, n);
    return computeStats(await readDoc(glb), glb.byteLength);
  }

  async function create(input: {
    title: string;
    glb: Uint8Array;
    source: "generate" | "import" | "build";
    label: string;
    generation?: Model3dManifest["generation"];
    /** model3d_build spec that produced this GLB (kept next to the version). */
    spec?: unknown;
  }): Promise<Model3dManifest> {
    await readDoc(input.glb); // validate before touching disk
    const title = input.title.trim() || "3D 모델";
    const id = `${slugify(title)}-${randomBytes(4).toString("hex")}`;
    const dir = dirOf(id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, versionFile(1)), input.glb);
    if (input.spec !== undefined) await writeFile(path.join(dir, specFile(1)), JSON.stringify(input.spec, null, 2));
    const m: Model3dManifest = {
      id,
      title,
      current: 1,
      versions: [{ n: 1, at: Date.now(), label: input.label, source: input.source }],
      ...(input.generation ? { generation: input.generation } : {}),
    };
    await writeManifest(m);
    return m;
  }

  async function importFile(filePath: string, title?: string): Promise<Model3dManifest> {
    const ext = path.extname(filePath).toLowerCase();
    const base = path.basename(filePath, path.extname(filePath));
    let glb: Uint8Array;
    if (ext === ".glb") {
      glb = new Uint8Array(await readFile(filePath));
    } else if (ext === ".gltf") {
      let json: Record<string, unknown>;
      try {
        json = JSON.parse(await readFile(filePath, "utf8"));
      } catch {
        throw new Error(`glTF JSON을 읽을 수 없음: ${filePath}`);
      }
      assertNoDraco(json);
      const doc = await (await getIO()).read(filePath);
      glb = await writeDoc(doc);
    } else {
      throw new Error(`지원하지 않는 형식: ${ext || "(확장자 없음)"} (.glb 또는 .gltf만 가능)`);
    }
    return create({ title: title?.trim() || base, glb, source: "import", label: `가져오기: ${path.basename(filePath)}` });
  }

  function edit(id: string, ops: Model3dOp[], label: string): Promise<{ manifest: Model3dManifest; stats: Model3dStats }> {
    return locked(id, async () => {
      if (!ops.length) throw new Error("적용할 op가 없음");
      const m = await manifest(id);
      const doc = await readDoc(await read(id));
      for (let i = 0; i < ops.length; i++) {
        try {
          await applyOp(doc, ops[i]);
        } catch (e) {
          throw new Error(`op ${i + 1} (${ops[i].op}) 실패: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      const glb = await writeDoc(doc);
      const st = computeStats(doc, glb.byteLength);
      const n = Math.max(...m.versions.map((v) => v.n)) + 1;
      await writeFile(path.join(dirOf(id), versionFile(n)), glb);
      const next: Model3dManifest = {
        ...m,
        current: n,
        versions: [...m.versions, { n, at: Date.now(), label, source: "edit", ops }],
      };
      await writeManifest(next);
      return { manifest: next, stats: st };
    });
  }

  /** New version from finished GLB bytes (model3d_build on an existing card). */
  function addVersion(
    id: string,
    input: { glb: Uint8Array; label: string; source: "build" | "generate" | "import"; spec?: unknown }
  ): Promise<{ manifest: Model3dManifest; stats: Model3dStats }> {
    return locked(id, async () => {
      const m = await manifest(id);
      const doc = await readDoc(input.glb); // validate before touching disk
      const n = Math.max(...m.versions.map((v) => v.n)) + 1;
      await writeFile(path.join(dirOf(id), versionFile(n)), input.glb);
      if (input.spec !== undefined) await writeFile(path.join(dirOf(id), specFile(n)), JSON.stringify(input.spec, null, 2));
      const next: Model3dManifest = {
        ...m,
        current: n,
        versions: [...m.versions, { n, at: Date.now(), label: input.label, source: input.source }],
      };
      await writeManifest(next);
      return { manifest: next, stats: computeStats(doc, input.glb.byteLength) };
    });
  }

  /**
   * The build spec behind a version, or null when that version wasn't built
   * from one (generated, imported, or changed later by model3d_edit).
   */
  async function readSpec(id: string, n?: number): Promise<unknown | null> {
    const m = await manifest(id);
    const v = n ?? m.current;
    try {
      return JSON.parse(await readFile(path.join(dirOf(id), specFile(v)), "utf8"));
    } catch {
      return null;
    }
  }

  function revert(id: string, n: number): Promise<Model3dManifest> {
    return locked(id, async () => {
      const m = await manifest(id);
      if (!m.versions.some((v) => v.n === n)) throw new Error(`버전 v${n}이 없음 (${m.versions.map((x) => `v${x.n}`).join(", ")})`);
      const next = { ...m, current: n };
      await writeManifest(next);
      return next;
    });
  }

  async function exportTo(id: string, outPath: string, target: Model3dExportTarget): Promise<{ path: string; bytes: number }> {
    if (target !== "web" && target !== "game" && target !== "raw") throw new Error(`알 수 없는 export target: ${String(target)}`);
    const out = path.extname(outPath).toLowerCase() === ".glb" ? outPath : `${outPath}.glb`;
    await mkdir(path.dirname(out), { recursive: true });
    if (target === "raw") {
      const m = await manifest(id);
      await read(id); // validates current exists
      await copyFile(path.join(dirOf(id), versionFile(m.current)), out);
      return { path: out, bytes: (await stat(out)).size };
    }
    const doc = await readDoc(await read(id));
    await doc.transform(dedup(), prune(), weld());
    if (target === "web") {
      await MeshoptEncoder.ready;
      await doc.transform(meshopt({ encoder: MeshoptEncoder, level: "medium" }));
    } else {
      // Game engines: plain float geometry, no compression extensions.
      for (const ext of doc.getRoot().listExtensionsUsed()) {
        if (ext.extensionName === "EXT_meshopt_compression") ext.dispose();
      }
      if (hasExtension(doc, "KHR_mesh_quantization")) {
        await doc.transform(dequantize());
        for (const ext of doc.getRoot().listExtensionsUsed()) {
          if (ext.extensionName === "KHR_mesh_quantization") ext.dispose();
        }
      }
    }
    const glb = await writeDoc(doc);
    await writeFile(out, glb);
    return { path: out, bytes: glb.byteLength };
  }

  return { create, importFile, manifest, read, stats, edit, addVersion, readSpec, revert, exportTo };
}

export type Model3dEngine = ReturnType<typeof createModel3dEngine>;
