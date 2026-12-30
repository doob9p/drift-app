import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAutomationsService } from "../electron/automations";
import { runClaudePrint } from "../electron/claude-print";
import { macZipFromFeed } from "../electron/updater";

const cli = vi.hoisted(() => ({ path: "" }));
vi.mock("../electron/claude-host", () => ({ detectClaudeCli: () => ({ ok: true, path: cli.path }) }));
vi.mock("@drift/host-local", () => ({ localShellEnv: () => ({}) }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, ipcMain: {} }));
vi.mock("electron-updater", () => ({ autoUpdater: {} }));

let dir = "";
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));
const temp = () => (dir = mkdtempSync(path.join(os.tmpdir(), "drift-proc-")));

describe.runIf(process.platform !== "win32")("claude -p", () => {
  const fake = (body: string) => {
    cli.path = path.join(temp(), "claude");
    writeFileSync(cli.path, `#!/bin/sh\n${body}\n`);
    chmodSync(cli.path, 0o755);
  };

  it("reports a non-zero exit as an error even with output", async () => {
    fake("cat >/dev/null; echo 'API Error'; exit 1");
    expect(await runClaudePrint({ prompt: "p" })).toEqual({ ok: false, error: "API Error" });
  });

  it("does not split a Korean character across chunks", async () => {
    fake("cat >/dev/null; printf '\\355\\225'; sleep 0.2; printf '\\234'");
    expect(await runClaudePrint({ prompt: "p" })).toEqual({ ok: true, text: "한" });
  });
});

describe("automations", () => {
  it("clears running when the run throws, and concurrent first loads agree", async () => {
    temp();
    const service = createAutomationsService({
      dataDir: () => dir,
      locale: () => "en",
      canOpenCard: () => false,
      send: () => undefined,
      notify: () => undefined,
      runPrint: async () => {
        throw new Error("boom");
      },
    });
    const [first, second] = await Promise.all([service.list(), service.list()]);
    expect(second.items.map((i) => i.id)).toEqual(first.items.map((i) => i.id));
    expect(second.items).toHaveLength(2);
    const added = await service.upsert({
      name: "bg",
      schedule: { days: [1], time: "10:00" },
      action: { kind: "claude", cwd: dir, prompt: "p", mode: "background" },
    });
    expect(await service.runNow(added.items.at(-1)!.id)).toEqual({ ok: false, error: "boom" });
    expect((await service.list()).running).toEqual([]);
  });
});

describe("update feed", () => {
  it("ignores the feed of another version", () => {
    const feed = "version: 2.0.0\nfiles:\n  - url: Drift-2.0.0-mac-arm64.zip\n    sha512: abc\n    size: 3\n";
    expect(macZipFromFeed(feed, "1.0.0")).toBeNull();
    expect(macZipFromFeed(feed, "2.0.0")?.fileName).toBe("Drift-2.0.0-mac-arm64.zip");
  });
});
