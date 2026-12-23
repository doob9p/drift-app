import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { registerVerifyIpc } from "../electron/verify-runner";

type Handler = (e: unknown, payload?: unknown) => Promise<any>;

function setup(dataDir: string) {
  const handlers = new Map<string, Handler>();
  const ipc = {
    handle: (channel: string, fn: Handler) => {
      handlers.set(channel, fn);
    },
  };
  registerVerifyIpc(ipc as never, { dataDir: () => dataDir });
  const call = (channel: string, payload?: unknown) =>
    handlers.get(channel)!(null, payload);
  return { call };
}

function initRepo(dir: string): void {
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(path.join(dir, "README.md"), "# test\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
}

const tempDirs: string[] = [];
afterEach(() => {
  for (const d of tempDirs.splice(0)) {
    try {
      rmSync(d, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

function tempDir(): string {
  const d = mkdtempSync(path.join(os.tmpdir(), "drift-verify-"));
  tempDirs.push(d);
  return d;
}

describe("verify-runner IPC", () => {
  it("skips auto verify when only docs changed, runs on manual, and reports failures", async () => {
    const dir = tempDir();
    const scriptDir = tempDir();
    const dataDir = tempDir();
    initRepo(dir);
    const marker = path.join(dir, ".ran");
    const okScript = path.join(scriptDir, "ok.js");
    const failScript = path.join(scriptDir, "fail.js");
    writeFileSync(okScript, `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "1");\n`);
    writeFileSync(
      failScript,
      `console.log("noise line"); console.error("src/app.ts(3,1): error TS2322: bad type"); process.exit(1);\n`
    );
    const node = JSON.stringify(process.execPath);
    const { call } = setup(dataDir);
    await call("verify:set-config", {
      cwd: dir,
      commands: [`${node} ${JSON.stringify(okScript)}`, `${node} ${JSON.stringify(failScript)}`],
      autoRetry: false,
    });

    // Docs-only change: auto trigger skips without running commands.
    writeFileSync(path.join(dir, "README.md"), "# changed\n");
    const skipped = await call("verify:run", { cwd: dir, trigger: "auto" });
    expect(skipped.status).toBe("skipped");
    expect(skipped.reason).toBe("no_code_changes");
    expect(existsSync(marker)).toBe(false);

    // Manual run still executes and stops at the failing command.
    const failed = await call("verify:run", { cwd: dir, trigger: "manual" });
    expect(failed.status).toBe("failed");
    expect(failed.commands).toHaveLength(2);
    expect(failed.commands[0].exitCode).toBe(0);
    expect(failed.commands[1].exitCode).toBe(1);
    expect(failed.errorSummary).toContain("error TS2322");
    expect(failed.summary).toContain("✓");
    expect(failed.summary).toContain("✗");
    expect(existsSync(marker)).toBe(true);

    // Code change + a passing command → auto verify passes.
    writeFileSync(path.join(dir, "src.ts"), "export const a = 1;\n");
    await call("verify:set-config", {
      cwd: dir,
      commands: [`${node} ${JSON.stringify(okScript)}`],
      autoRetry: true,
    });
    const passed = await call("verify:run", { cwd: dir, trigger: "auto" });
    expect(passed.status).toBe("passed");
    expect(passed.changedFiles).toContain("src.ts");
    expect(passed.commands[0].exitCode).toBe(0);
  });

  it("auto-detects package.json scripts and reports config views", async () => {
    const dir = tempDir();
    const dataDir = tempDir();
    initRepo(dir);
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        scripts: { typecheck: "tsc --noEmit", test: "vitest run" },
      })
    );
    const { call } = setup(dataDir);
    const view = await call("verify:get-config", { cwd: dir });
    expect(view.detected).toEqual(["npm run typecheck", "npm test"]);
    expect(view.configured).toBeNull();
    expect(view.effective).toEqual(["npm run typecheck", "npm test"]);
    expect(view.source).toBe("auto");
    expect(view.autoRetry).toBe(false);

    const saved = await call("verify:set-config", {
      cwd: dir,
      commands: ["npm run lint"],
      autoRetry: true,
    });
    expect(saved.source).toBe("config");
    expect(saved.effective).toEqual(["npm run lint"]);
    expect(saved.autoRetry).toBe(true);

    const reset = await call("verify:set-config", { cwd: dir, commands: null });
    expect(reset.source).toBe("auto");
  });

  it("skips when there are no commands and when the folder is not a git repo", async () => {
    const dir = tempDir();
    const dataDir = tempDir();
    initRepo(dir);
    writeFileSync(path.join(dir, "a.ts"), "export {};\n");
    const { call } = setup(dataDir);
    const none = await call("verify:run", { cwd: dir, trigger: "manual" });
    expect(none.status).toBe("skipped");
    expect(none.reason).toBe("no_commands");

    const plain = tempDir();
    const notRepo = await call("verify:run", { cwd: plain, trigger: "manual" });
    expect(notRepo.status).toBe("skipped");
    expect(notRepo.reason).toBe("not_repo");
  }, 15_000);
});
