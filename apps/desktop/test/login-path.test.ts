import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readLoginPath, readLoginPathSync } from "@drift/host-local";

describe.skipIf(process.platform === "win32")("login shell PATH", () => {
  let dir: string;
  const shell = (body: string) => {
    const file = path.join(dir, "shell");
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
    return file;
  };
  beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), "drift-shell-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("is read the same way with and without blocking", async () => {
    const sh = shell("echo /opt/tools/bin:/usr/bin:/opt/tools/bin");
    expect(readLoginPathSync(sh)).toBe("/opt/tools/bin:/usr/bin");
    expect(await readLoginPath(sh)).toBe("/opt/tools/bin:/usr/bin");
  });

  // An interactive zsh or bash does not stop on SIGTERM.
  it("gives up at the limit on a shell that ignores SIGTERM", async () => {
    const sh = shell("trap '' TERM\ni=0\nwhile [ $i -lt 40 ]; do sleep 0.1; i=$((i+1)); done\necho /late");
    for (const read of [readLoginPathSync, readLoginPath]) {
      const from = Date.now();
      expect(await read(sh, 300)).toBeNull();
      expect(Date.now() - from).toBeLessThan(2000);
    }
  });

  it("is null when the shell is missing or fails", async () => {
    for (const sh of [path.join(dir, "none"), shell("echo /x; exit 3")]) {
      expect(readLoginPathSync(sh)).toBeNull();
      expect(await readLoginPath(sh)).toBeNull();
    }
  });
});
