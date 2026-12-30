import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadConflicts, localCopyConflicts, remoteExistingCommand } from "../electron/safe-fs.js";
import { createUnsavedGuard } from "../electron/unsaved-guard.js";
import { confirmOverwrite } from "../src/renderer/overwrite.js";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "drift-guards-"));
  mkdirSync(path.join(dir, "src"));
  mkdirSync(path.join(dir, "dest", "folder"), { recursive: true });
  writeFileSync(path.join(dir, "dest", "it's.txt"), "old");
  writeFileSync(path.join(dir, "src", "it's.txt"), "new");
  writeFileSync(path.join(dir, "src", "new.txt"), "new");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const at = (...p: string[]) => path.join(dir, ...p);

describe("overwrite check", () => {
  it("lists existing names for a local copy, not the same file", async () => {
    const names = await localCopyConflicts([at("src", "it's.txt"), at("src", "new.txt"), at("x", "folder")], at("dest"));
    expect(names).toEqual(["it's.txt", "folder"]);
    expect(await localCopyConflicts([at("dest", "it's.txt")], at("dest"))).toEqual([]);
  });

  it("lists existing names for a download", async () => {
    expect(await downloadConflicts(["/remote/folder/", "/remote/other"], at("dest"))).toEqual(["folder"]);
  });

  it.runIf(process.platform !== "win32")("asks the remote shell, also below ~", () => {
    const run = (target: string) =>
      execFileSync("sh", ["-c", remoteExistingCommand(target, ["nope", "it's.txt", "folder"])], {
        env: { ...process.env, HOME: dir },
      }).toString().trim().split("\n");
    expect(run(at("dest"))).toEqual(["1", "2"]);
    expect(run("~/dest")).toEqual(["1", "2"]);
  });

  it("asks once, and does nothing more when cancelled", async () => {
    const run = vi.fn(async (overwrite: boolean) => (overwrite ? { ok: true as const } : { conflicts: ["a", "b"] }));
    const ask = vi.fn(async () => false);
    expect(await confirmOverwrite(run, ask)).toEqual({ cancelled: true });
    expect(run).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith(["a", "b"]);
    expect(await confirmOverwrite(run, async () => true)).toEqual({ ok: true });
  });
});

describe("unsaved guard", () => {
  it("keeps the app open on cancel and asks only once after discard", () => {
    const ask = vi.fn(() => false);
    const guard = createUnsavedGuard(ask);
    expect(guard.allow()).toBe(true);
    guard.set(["a.txt"]);
    expect(guard.allow()).toBe(false);
    expect(guard.blocked()).toBe(true);
    ask.mockReturnValue(true);
    expect(guard.allow()).toBe(true);
    expect(guard.allow()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
    guard.rearm();
    expect(guard.blocked()).toBe(true);
  });
});
