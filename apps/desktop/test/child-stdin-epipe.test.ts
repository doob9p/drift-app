import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ spawn: null as null | (() => unknown) }));
vi.mock("node:child_process", async (original) => {
  const real = await original<typeof import("node:child_process")>();
  return { ...real, spawn: ((...args: Parameters<typeof real.spawn>) => (fake.spawn ? fake.spawn() : real.spawn(...args))) as typeof real.spawn };
});
vi.mock("../electron/claude-host", () => ({ detectClaudeCli: () => ({ ok: true, path: "/fake/claude", source: "path" }) }));

import { queryClaudeCliModels } from "../electron/claude-models";
import { commitStaged } from "../electron/git-changes";

const epipe = () => Object.assign(new Error("write EPIPE"), { code: "EPIPE" });

// A program that ends before reading its input makes the write fail with EPIPE. Unhandled, that
// opened a blocking error box: at startup the app stayed on "Starting… 0%" and could not be quit.
describe("a program that ends before reading its input", () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(path.join(os.tmpdir(), "drift-epipe-"))));
  afterEach(() => {
    fake.spawn = null;
    rmSync(dir, { recursive: true, force: true });
  });

  it("only means no model list from the Claude CLI", async () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: () => true });
    fake.spawn = () => child;
    const models = queryClaudeCliModels();
    expect(() => child.stdin.emit("error", epipe())).not.toThrow();
    child.emit("close", 1);
    expect(await models).toBeNull();
  });

  it("is reported as a failed commit", async () => {
    const uncaught: Error[] = [];
    const note = (err: Error) => void uncaught.push(err);
    const before = process.listeners("uncaughtException");
    process.removeAllListeners("uncaughtException").on("uncaughtException", note);
    try {
      // Not a repository: git quits at once, and the message is larger than the pipe holds.
      expect(await commitStaged(dir, "x".repeat(4 * 1024 * 1024))).toHaveProperty("error");
      await new Promise((r) => setTimeout(r, 50));
    } finally {
      process.removeListener("uncaughtException", note);
      for (const l of before) process.on("uncaughtException", l);
    }
    expect(uncaught).toEqual([]);
  });
});
