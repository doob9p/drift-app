import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createFlowsStore } from "../electron/flows-store";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function store() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "drift-ftag-"));
  dirs.push(dir);
  return { dir, s: createFlowsStore(() => dir) };
}

const step = { id: "s1", kind: "local" as const, label: "Build", command: "echo" };

describe("flow tags", () => {
  it("creates, renames, recolors and rejects duplicate names", async () => {
    const { s } = store();
    const dev = await s.saveTag({ name: "  DEV ", color: "blue" });
    if ("error" in dev) throw new Error(dev.error);
    expect(dev).toMatchObject({ name: "DEV", color: "blue" });
    expect(await s.saveTag({ name: "dev" })).toEqual({ error: "name_taken" });
    expect(await s.saveTag({ name: "   " })).toEqual({ error: "name_required" });
    expect(await s.saveTag({ id: "nope", name: "x" })).toEqual({ error: "not_found" });

    const renamed = await s.saveTag({ id: dev.id, name: "Dev" });
    expect(renamed).toMatchObject({ id: dev.id, name: "Dev", color: "blue" });
    const recolored = await s.saveTag({ id: dev.id, name: "Dev", color: "bogus" });
    expect(recolored).toMatchObject({ color: "gray" });
    expect(await s.listTags()).toHaveLength(1);
  });

  it("puts tags on flows, keeps them across upserts and drops them on delete", async () => {
    const { s, dir } = store();
    const a = await s.saveTag({ name: "DEV" });
    const b = await s.saveTag({ name: "PROD" });
    if ("error" in a || "error" in b) throw new Error("tag");
    const flow = await s.upsert({ name: "Deploy", steps: [step], folder: "web" });

    const tagged = await s.setFlowTags(flow.id, [a.id, "unknown", b.id, a.id]);
    expect(tagged?.tags).toEqual([a.id, b.id]);

    // An upsert that does not mention tags (folder move, MCP edit) keeps them.
    const moved = await s.upsert({ id: flow.id, name: "Deploy", steps: [step], folder: null });
    expect(moved.tags).toEqual([a.id, b.id]);
    expect(moved.folder).toBeUndefined();

    expect(await s.deleteTag(a.id)).toBe(true);
    expect((await s.get(flow.id))?.tags).toEqual([b.id]);
    expect(await s.listTags()).toEqual([b]);

    const cleared = await s.upsert({ id: flow.id, name: "Deploy", steps: [step], tags: [] });
    expect(cleared.tags).toBeUndefined();

    const file = JSON.parse(readFileSync(path.join(dir, "flows.json"), "utf8"));
    expect(file.tags).toEqual([b]);
    expect(file.flows).toHaveLength(1);
  });

  it("reads an older flows.json with no tags", async () => {
    const { s, dir } = store();
    writeFileSync(path.join(dir, "flows.json"), JSON.stringify({ flows: [{ id: "f1", name: "Old", steps: [step] }] }));
    expect(await s.listTags()).toEqual([]);
    expect((await s.get("f1"))?.tags).toBeUndefined();
    const t = await s.saveTag({ name: "DEV" });
    if ("error" in t) throw new Error(t.error);
    expect((await s.list()).map((f) => f.name)).toEqual(["Old"]);
  });
});
