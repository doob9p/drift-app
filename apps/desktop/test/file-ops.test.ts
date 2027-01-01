import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyName, createLocal, pasteLocal, remoteCreateCommand, remotePasteCommand } from "../electron/file-ops";

let dir: string;
const at = (p: string) => path.join(dir, p);
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "file ops '"));
  mkdirSync(at("src/sub"), { recursive: true });
  writeFileSync(at("src/a.ts"), "A");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The SSH commands are plain `sh`, so they run here too. */
const sh = (command: string) => execFileSync("sh", ["-c", command], { encoding: "utf8", stdio: "pipe" });

/** An SSH host has POSIX paths; on Windows, Git's sh takes them as C:/… */
const posix = (p: string) => p.replaceAll(path.sep, "/");

const backends = [
  { name: "local", create: createLocal, paste: pasteLocal },
  {
    name: "ssh",
    create: async (t: string, k: "file" | "dir") => void sh(remoteCreateCommand(posix(t), k)),
    paste: async (f: string, d: string, move: boolean) => sh(remotePasteCommand(posix(f), posix(d), move)),
  },
];

describe.each(backends)("file tree operations ($name)", ({ create, paste }) => {
  it("creates files with their folders and never replaces one", async () => {
    await create(at("new/deep/x.ts"), "file");
    expect(readFileSync(at("new/deep/x.ts"), "utf8")).toBe("");
    await create(at("folder"), "dir");
    expect(existsSync(at("folder"))).toBe(true);
    await expect(create(at("src/a.ts"), "file")).rejects.toThrow();
    expect(readFileSync(at("src/a.ts"), "utf8")).toBe("A");
  });

  it("copies beside an existing name and moves only to a free one", async () => {
    await paste(at("src/a.ts"), at("src"), false);
    await paste(at("src/a.ts"), at("src"), false);
    expect(readFileSync(at("src/a copy 2.ts"), "utf8")).toBe("A");
    await paste(at("src/a copy.ts"), at("src/sub"), true);
    expect(existsSync(at("src/a copy.ts"))).toBe(false);
    writeFileSync(at("src/sub/a.ts"), "keep");
    await expect(paste(at("src/a.ts"), at("src/sub"), true)).rejects.toThrow();
    expect(readFileSync(at("src/sub/a.ts"), "utf8")).toBe("keep");
    await expect(paste(at("src"), at("src/sub"), false)).rejects.toThrow();
  });
});

describe("copyName", () => {
  it("keeps the extension", () => {
    expect([copyName("a.ts", 1), copyName("dir", 2), copyName(".env", 1)]).toEqual(["a copy.ts", "dir copy 2", ".env copy"]);
  });
});
