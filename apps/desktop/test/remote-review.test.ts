import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPrivatePath, reviewChanges, reviewDiff, reviewFile } from "../electron/remote/review";
import { loopbackUrl } from "../electron/remote/preview-url";
import { createResetWatch, usageWindows } from "../electron/remote/usage";

let dir: string;
let repo: string;
const write = (name: string, text: string) => {
  mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
  writeFileSync(path.join(repo, name), text);
};
const git = (...args: string[]) =>
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args]);

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "review-"));
  repo = path.join(dir, "repo");
  mkdirSync(repo);
  git("init", "-q", "-b", "main");
  write("src/a.ts", "one\n");
  write(".env", "KEY=1\n");
  git("add", "-A");
  git("commit", "-qm", "first");
  write("src/a.ts", "two\n");
  write(".env", "KEY=2\n");
  write("src/new.ts", "fresh\n");
  writeFileSync(path.join(dir, "outside.txt"), "secret");
  symlinkSync(path.join(dir, "outside.txt"), path.join(repo, "link.txt"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("phone review", () => {
  it("lists changes and shows their diffs", async () => {
    const changes = await reviewChanges(repo);
    expect(changes.repo && changes.branch).toBe("main");
    expect(changes.repo && changes.files.map((f) => f.path)).toContain("src/new.ts");
    expect(await reviewDiff(repo, "src/a.ts")).toMatchObject({ diff: expect.stringContaining("+two") });
    expect(await reviewDiff(repo, "src/new.ts")).toMatchObject({ diff: expect.stringContaining("+fresh") });
  });

  it("gives no diff for a secret or for a file that did not change", async () => {
    expect(await reviewDiff(repo, ".env")).toEqual({ error: "private" });
    expect(await reviewDiff(repo, "../outside.txt")).toEqual({ error: "no_file" });
  });

  it("opens a file by path, from a subfolder, or by a name only one file has", async () => {
    const want = { path: "src/a.ts", text: "two\n" };
    expect(await reviewFile(repo, "src/a.ts")).toEqual(want);
    expect(await reviewFile(path.join(repo, "src"), "a.ts")).toEqual(want);
    expect(await reviewFile(repo, "a.ts")).toEqual(want);
    expect(await reviewFile(repo, path.join(repo, "src/a.ts"))).toEqual(want);
  });

  it("opens nothing outside the project and no secret", async () => {
    for (const ref of ["../outside.txt", "link.txt", path.join(dir, "outside.txt"), "/etc/hosts"]) {
      expect(await reviewFile(repo, ref)).toEqual({ error: "no_file" });
    }
    expect(await reviewFile(repo, ".env")).toEqual({ error: "private" });
    expect(await reviewFile(repo, ".git/config")).toEqual({ error: "private" });
  });

  it("knows which names are private", () => {
    for (const p of [".env.local", "a/server.pem", "id_rsa", "config/credentials.json", "secrets.yml", ".ssh/config"]) {
      expect(isPrivatePath(p), p).toBe(true);
    }
    for (const p of ["src/a.ts", ".github/workflows/ci.yml", ".gitignore", "src/secret-santa.ts"]) {
      expect(isPrivatePath(p), p).toBe(false);
    }
  });

  it("takes pictures of this Mac's own pages only", () => {
    expect(loopbackUrl("3000")).toBe("http://localhost:3000/");
    expect(loopbackUrl("localhost:5173/login")).toBe("http://localhost:5173/login");
    expect(loopbackUrl("https://127.0.0.1:8443")).toBe("https://127.0.0.1:8443/");
    for (const bad of ["example.com", "http://localhost.evil.com", "http://localhost@evil.com", "file:///etc/hosts", "http://192.168.0.1", ""]) {
      expect(loopbackUrl(bad), bad).toBeNull();
    }
  });

  it("drops windows that have reset and says so once when a full one does", () => {
    const at = (resetsAt: number, usedPercent: number) => ({ fiveHour: { usedPercent, resetsAt } });
    expect(usageWindows(at(10, 95), null, 20_000)).toEqual([]);
    const watch = createResetWatch();
    expect(watch(usageWindows(at(100, 95), null, 0), 0)).toEqual([]);
    expect(watch([], 100_000)).toEqual(["claude"]);
    expect(watch([], 200_000)).toEqual([]);
  });
});
