import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyRacePatch, raceBase, racePatch } from "../electron/race";

function sh(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
}

function repo(): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "drift-race-")));
  sh(dir, "init", "-q");
  sh(dir, "config", "user.email", "t@t");
  sh(dir, "config", "user.name", "t");
  writeFileSync(path.join(dir, "a.txt"), "one\n");
  sh(dir, "add", ".");
  sh(dir, "commit", "-qm", "init");
  return dir;
}

describe("race adopt (real git)", () => {
  it("applies a racer's edits, commits and new files to the original folder, uncommitted", async () => {
    const src = repo();
    const base = await raceBase(src);
    if ("error" in base) throw new Error(base.error);
    const wt = `${src}-wt`;
    sh(src, "worktree", "add", "-q", "-b", "drift/race/t-codex", wt, base.head);
    // The racer commits one change and leaves another, plus a new file.
    writeFileSync(path.join(wt, "a.txt"), "one\ntwo\n");
    sh(wt, "commit", "-qam", "racer commit");
    writeFileSync(path.join(wt, "a.txt"), "one\ntwo\nthree\n");
    writeFileSync(path.join(wt, "new.txt"), "fresh\n");

    const p = await racePatch(wt, base.head);
    if ("error" in p) throw new Error(p.error);
    expect(p.stat).toContain("a.txt");
    expect(p.stat).toContain("new.txt");
    expect(await applyRacePatch(src, p.patch)).toEqual({ ok: true });

    expect(readFileSync(path.join(src, "a.txt"), "utf8")).toBe("one\ntwo\nthree\n");
    expect(readFileSync(path.join(src, "new.txt"), "utf8")).toBe("fresh\n");
    // Nothing committed or staged in the original repo.
    expect(sh(src, "rev-parse", "HEAD").trim()).toBe(base.head);
    expect(sh(src, "diff", "--cached", "--name-only").trim()).toBe("");
  });

  it("refuses a patch that conflicts with local edits and leaves them alone", async () => {
    const src = repo();
    const base = await raceBase(src);
    if ("error" in base) throw new Error(base.error);
    const wt = `${src}-wt`;
    sh(src, "worktree", "add", "-q", "-b", "drift/race/t-claude", wt, base.head);
    writeFileSync(path.join(wt, "a.txt"), "racer\n");
    writeFileSync(path.join(src, "a.txt"), "mine\n");
    const p = await racePatch(wt, base.head);
    if ("error" in p) throw new Error(p.error);
    const r = await applyRacePatch(src, p.patch);
    expect("error" in r).toBe(true);
    expect(readFileSync(path.join(src, "a.txt"), "utf8")).toBe("mine\n");
  });

  it("reports an empty result", async () => {
    const src = repo();
    const base = await raceBase(src);
    if ("error" in base) throw new Error(base.error);
    const wt = `${src}-wt`;
    sh(src, "worktree", "add", "-q", "-b", "drift/race/t-gemini", wt, base.head);
    expect(await racePatch(wt, base.head)).toEqual({ error: "empty" });
  });
});
