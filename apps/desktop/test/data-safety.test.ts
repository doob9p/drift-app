import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readJsonSafe, writeFileAtomic } from "../../../packages/core/src/atomic-file";
import {
  buildSshArgs,
  rsyncProtectsArgs,
  rsyncRemotePath,
  rsyncShellWord,
} from "../../../packages/host-ssh/src";
import { createFlowsStore } from "../electron/flows-store";
import { discardPaths } from "../electron/git-changes";
import { createJournalBackup, listJournalBackups, restoreJournalBackup } from "../electron/journal-backup";
import { remoteRenameCommand, remoteWriteCommand, renameNoClobber, RENAME_TARGET_EXISTS } from "../electron/safe-fs";

const paths = vi.hoisted(() => ({ userData: "" }));
vi.mock("electron", () => ({
  app: { getPath: () => paths.userData, getVersion: () => "0.0.0" },
}));

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "drift-safety-"));
  paths.userData = dir;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const at = (...p: string[]) => path.join(dir, ...p);
const read = (f: string) => readFileSync(f, "utf8");
const posix = process.platform !== "win32";

describe("atomic data files", () => {
  it.runIf(posix)("keeps mode and symlink, and leaves no temp file", async () => {
    writeFileSync(at("real.json"), "{}");
    chmodSync(at("real.json"), 0o600);
    symlinkSync(at("real.json"), at("link.json"));
    await Promise.all([writeFileAtomic(at("link.json"), "1"), writeFileAtomic(at("link.json"), "2")]);
    expect(lstatSync(at("link.json")).isSymbolicLink()).toBe(true);
    expect(read(at("real.json"))).toBe("2");
    expect(statSync(at("real.json")).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir).sort()).toEqual(["link.json", "real.json"]);
  });

  it("copies a broken file once before it can be overwritten", async () => {
    writeFileSync(at("board.json"), "{broken");
    expect(await readJsonSafe(at("board.json"))).toBeUndefined();
    expect(await readJsonSafe(at("board.json"))).toBeUndefined();
    const copies = readdirSync(dir).filter((n) => n.includes(".corrupt-"));
    expect(copies).toHaveLength(1);
    expect(read(at(copies[0]!))).toBe("{broken");
  });

  it("does not lose flows saved at the same time", async () => {
    const store = createFlowsStore(() => dir);
    await Promise.all([store.upsert({ name: "a", steps: [] }), store.upsert({ name: "b", steps: [] })]);
    expect((await store.list()).map((f) => f.name).sort()).toEqual(["a", "b"]);
  });
});

describe("journal restore", () => {
  it("restores the oldest of ten backups without pruning it", async () => {
    const note = at("drift", "journal", "n", "body.md");
    mkdirSync(path.dirname(note), { recursive: true });
    const backupRoot = at("backups");
    for (let i = 0; i < 10; i++) {
      writeFileSync(note, `v${i}`);
      await createJournalBackup({ backupRoot });
      await new Promise((r) => setTimeout(r, 3));
    }
    const oldest = (await listJournalBackups(backupRoot)).at(-1)!;
    expect(await restoreJournalBackup({ snapshotPath: oldest.path, backupRoot })).toEqual({ ok: true });
    expect(read(note)).toBe("v0");
    expect(existsSync(oldest.path)).toBe(true);
    expect(readdirSync(at("drift"))).toEqual(["journal"]);
  });
});

describe("rename", () => {
  it("refuses to replace a file but allows a case-only rename", async () => {
    writeFileSync(at("a"), "a");
    writeFileSync(at("b"), "b");
    await expect(renameNoClobber(at("a"), at("b"))).rejects.toThrow("Already exists");
    expect(read(at("b"))).toBe("b");
    await renameNoClobber(at("a"), at("A"));
    expect(readdirSync(dir).sort()).toEqual(["A", "b"]);
  });

  it.runIf(posix)("does the same on the remote side", () => {
    writeFileSync(at("a it's"), "a");
    writeFileSync(at("b"), "b");
    const run = (from: string, to: string) =>
      spawnSync("sh", ["-c", remoteRenameCommand(at(from), at(to))]).status;
    expect(run("a it's", "b")).toBe(RENAME_TARGET_EXISTS);
    expect(run("a it's", "A it's")).toBe(0);
    expect(readdirSync(dir).sort()).toEqual(["A it's", "b"]);
  });
});

describe.runIf(posix)("remote save", () => {
  const save = (target: string, text: string, bytes = Buffer.byteLength(text)) =>
    spawnSync("sh", ["-c", remoteWriteCommand(target, bytes)], {
      input: Buffer.from(text).toString("base64"),
    }).status;

  it("keeps mode and symlink", () => {
    writeFileSync(at("run.sh"), "old");
    chmodSync(at("run.sh"), 0o750);
    symlinkSync("run.sh", at("link"));
    expect(save(at("link"), "한글 new")).toBe(0);
    expect(lstatSync(at("link")).isSymbolicLink()).toBe(true);
    expect(read(at("run.sh"))).toBe("한글 new");
    expect(statSync(at("run.sh")).mode & 0o777).toBe(0o750);
    expect(save(at("new file"), "x")).toBe(0);
    expect(read(at("new file"))).toBe("x");
  });

  it("leaves the file alone when the payload is cut short", () => {
    writeFileSync(at("f"), "old");
    expect(save(at("f"), "part", 100)).not.toBe(0);
    expect(read(at("f"))).toBe("old");
    expect(readdirSync(dir)).toEqual(["f"]);
  });
});

describe("git discard", () => {
  it("treats brackets and stars as part of the name", async () => {
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args]);
    git("init", "-q");
    for (const f of ["[ab].txt", "a.txt"]) writeFileSync(at(f), "1");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
    for (const f of ["[ab].txt", "a.txt"]) writeFileSync(at(f), "2");
    expect(await discardPaths(dir, ["[ab].txt"])).toEqual({ ok: true });
    expect(read(at("[ab].txt"))).toBe("1");
    expect(read(at("a.txt"))).toBe("2");
  });
});

describe("ssh and rsync arguments", () => {
  it("escapes remote paths only for an rsync that does not", () => {
    expect(rsyncProtectsArgs("openrsync: protocol version 29\nrsync version 2.6.9 compatible")).toBe(false);
    expect(rsyncProtectsArgs("rsync  version 3.2.3  protocol version 31")).toBe(false);
    expect(rsyncProtectsArgs("rsync  version 3.4.1  protocol version 32")).toBe(true);
    expect(rsyncRemotePath("/a b/c", false)).toBe("'/a b/c'");
    expect(rsyncRemotePath("~/a b", false)).toBe("~/'a b'");
    expect(rsyncRemotePath("~/", false)).toBe("~/");
    expect(rsyncRemotePath("/a b/c", true)).toBe("/a b/c");
  });

  it.runIf(posix)("quotes option paths under a home folder with a space", () => {
    const home = process.env.HOME;
    process.env.HOME = at("my home");
    try {
      const args = buildSshArgs({ host: "h", user: "u" } as never, { tty: false });
      const known = args.find((a) => a.startsWith("UserKnownHostsFile="))!;
      expect(known).toBe(`UserKnownHostsFile="${at("my home", ".ssh", "drift", "known_hosts")}"`);
      expect(rsyncShellWord(known)).toBe(`'${known}'`);
    } finally {
      process.env.HOME = home;
    }
  });
});
