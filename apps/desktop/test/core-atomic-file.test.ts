import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readJsonSafe,
  withFileLock,
  writeFileAtomic,
  writeFileAtomicSync,
} from "../../../packages/core/src/atomic-file";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "drift-atomic-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const at = (name: string) => path.join(dir, name);

describe("file lock", () => {
  it("runs calls one at a time, even after one fails", async () => {
    const log: string[] = [];
    const first = withFileLock("k", async () => {
      await new Promise((r) => setTimeout(r, 10));
      log.push("first");
      throw new Error("boom");
    });
    const second = withFileLock("k", async () => log.push("second"));
    await expect(first).rejects.toThrow("boom");
    await second;
    expect(log).toEqual(["first", "second"]);
  });
});

describe("safe reads and writes", () => {
  it("treats a missing file as empty without leaving a copy", async () => {
    expect(await readJsonSafe(at("none.json"))).toBeUndefined();
    expect(readdirSync(dir)).toEqual([]);
  });

  it("keeps a copy of JSON that has the wrong shape", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    writeFileSync(at("s.json"), "{}");
    expect(await readJsonSafe(at("s.json"), Array.isArray)).toBeUndefined();
    expect(readdirSync(dir).filter((n) => n.startsWith("s.json.corrupt-"))).toHaveLength(1);
  });

  it("refuses to overwrite what it could neither read nor back up", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // A folder where the file should be fails both the read and the copy.
    mkdirSync(at("board.json"));
    expect(await readJsonSafe(at("board.json"))).toBeUndefined();
    await expect(writeFileAtomic(at("board.json"), "x")).rejects.toThrow("Refusing to overwrite");
    expect(() => writeFileAtomicSync(at("board.json"), "x")).toThrow("Refusing to overwrite");
  });

  it("writes synchronously and leaves no temp file", () => {
    writeFileAtomicSync(at("a"), "1");
    writeFileAtomicSync(at("a"), "2");
    expect(readFileSync(at("a"), "utf8")).toBe("2");
    expect(readdirSync(dir)).toEqual(["a"]);
  });
});
