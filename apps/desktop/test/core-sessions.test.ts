import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseSshConfig, SessionStore } from "../../../packages/core/src/sessions";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "drift-sessions-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const open = async () => {
  const store = new SessionStore(path.join(dir, "data"));
  await store.load();
  return store;
};

describe("saved SSH sessions", () => {
  it("starts empty and survives a reload, sorted by name", async () => {
    const store = await open();
    expect(store.list()).toEqual([]);
    await store.upsert({ name: "web", host: "w", user: "u" });
    await store.upsert({ name: "db", host: "d", user: "u", port: 2222 });
    const again = await open();
    expect(again.list().map((s) => [s.name, s.port])).toEqual([
      ["db", 2222],
      ["web", undefined],
    ]);
  });

  it("edits in place, clearing emptied fields and keeping the creation time", async () => {
    const store = await open();
    const made = await store.upsert({ name: "a", host: "h", user: "u", port: 22, proxyJump: "j", folder: "f" });
    const edited = await store.upsert({ id: made.id, name: "b", host: "h2", user: "u" });
    expect(edited).toMatchObject({ id: made.id, name: "b", host: "h2", createdAt: made.createdAt });
    expect(edited.port).toBeUndefined();
    expect(edited.proxyJump).toBeUndefined();
    expect(edited.folder).toBeUndefined();
    expect((await open()).list()).toHaveLength(1);
  });

  it("removes only a known id", async () => {
    const store = await open();
    const made = await store.upsert({ name: "a", host: "h", user: "u" });
    expect(await store.remove("nope")).toBe(false);
    expect(await store.remove(made.id)).toBe(true);
    expect(store.get(made.id)).toBeUndefined();
    expect(JSON.parse(readFileSync(path.join(dir, "data", "sessions.json"), "utf8"))).toEqual([]);
  });
});

describe("ssh config import", () => {
  it("reads host blocks and skips patterns", () => {
    const config = [
      "# comment",
      "Host *",
      "  User everyone",
      "Host web www",
      "  HostName 10.0.0.1  # trailing comment",
      "  User deploy",
      "  Port 2222",
      "  IdentityFile ~/.ssh/web",
      "  ProxyJump bastion",
      "host plain",
      "  port abc",
      "Host dev-?",
      "  HostName x",
    ].join("\r\n");
    expect(parseSshConfig(config)).toEqual([
      {
        sshConfigHost: "web",
        host: "10.0.0.1",
        user: "deploy",
        port: 2222,
        identityFile: "~/.ssh/web",
        proxyJump: "bastion",
      },
      { sshConfigHost: "plain", host: "plain", port: undefined },
    ]);
  });
});
