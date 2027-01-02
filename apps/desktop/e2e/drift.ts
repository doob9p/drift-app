import { _electron, expect, test as base, type ElectronApplication, type Page, type TestInfo } from "@playwright/test";
import { execFile, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Stands in for the real CLI: only what the MCP window asks for. */
const FAKE_CLAUDE = `#!/bin/sh
[ "$1 $2" = "mcp list" ] && echo "demo: https://example.com/mcp - ✔ Connected"
[ "$1" = "--version" ] && echo "2.0.0 (Claude Code)"
exit 0
`;

export type Drift = {
  /** Throwaway HOME: the app never sees the real ~/.claude or ~/.ssh. */
  home: string;
  project: string;
  launch(env?: Record<string, string>): Promise<{ app: ElectronApplication; page: Page }>;
  /** The app as soon as its process is up, before the window has started. */
  app(): Promise<ElectronApplication>;
};

/** How long the app may take to quit before it counts as hung. */
const QUIT_LIMIT_MS = 15_000;

/** An app that hangs leaves nothing in the trace: keep the app's output and where its main process is stuck. */
async function attachHang(info: TestInfo, pid: number | undefined, output: string): Promise<void> {
  await info.attach("app-output", { body: output || "(none)", contentType: "text/plain" });
  if (process.platform !== "darwin" || !pid) return;
  const file = info.outputPath("main-process-sample.txt");
  const failed = await new Promise<Error | null>((resolve) =>
    execFile("/usr/bin/sample", [String(pid), "2", "-file", file], { timeout: 20_000, killSignal: "SIGKILL" }, resolve)
  );
  if (failed) await info.attach("main-process-sample", { body: String(failed), contentType: "text/plain" });
  else await info.attach("main-process-sample", { path: file, contentType: "text/plain" });
}

/** The process is kept from launch: a closed app no longer hands it out. */
type Running = { app: ElectronApplication; child: ChildProcess; output: string };

/** False when the app had to be killed: a hung one would hold the worker until the test timeout. */
async function quit({ app, child, output }: Running, info: TestInfo): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const closed = await Promise.race([
    app.close().then(() => true, () => true),
    new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), QUIT_LIMIT_MS))),
  ]);
  clearTimeout(timer);
  if (!closed) {
    await attachHang(info, child.pid, output);
    child.kill("SIGKILL");
  }
  return closed;
}

export const test = base.extend<{ drift: Drift }>({
  drift: async ({}, use, testInfo) => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "drift-e2e-")));
    const home = path.join(root, "home");
    const project = path.join(home, "proj");
    const bin = path.join(home, ".local", "bin");
    mkdirSync(project, { recursive: true });
    mkdirSync(bin, { recursive: true });
    writeFileSync(path.join(home, "notes.txt"), "hello\n");
    writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ projects: { [project]: {} } }));
    writeFileSync(path.join(bin, "claude"), FAKE_CLAUDE);
    chmodSync(path.join(bin, "claude"), 0o755);

    const apps: Running[] = [];
    const errors: string[] = [];
    let started = (_app: ElectronApplication) => {};
    const first = new Promise<ElectronApplication>((resolve) => (started = resolve));
    await use({
      home,
      project,
      app: () => first,
      async launch(env = {}) {
        const app = await _electron.launch({
          args: [path.resolve(__dirname, "..")],
          env: {
            ...(process.env as Record<string, string>),
            HOME: home,
            USERPROFILE: home,
            DRIFT_USER_DATA: path.join(root, "data"),
            ...env,
          },
        });
        const child = app.process();
        const running: Running = { app, child, output: "" };
        apps.push(running);
        for (const stream of [child.stdout, child.stderr]) stream?.on("data", (d) => (running.output += d));
        started(app);
        try {
          const page = await app.firstWindow();
          page.on("pageerror", (err) => errors.push(err.message));
          // The first terminal appearing means the renderer finished starting.
          await expect(page.locator(".board-card-terminal .xterm-rows").first()).toContainText(/\S/);
          return { app, page };
        } catch (err) {
          await attachHang(testInfo, child.pid, running.output);
          throw err;
        }
      },
    });
    for (const app of apps) if (!(await quit(app, testInfo))) errors.push(`the app did not quit within ${QUIT_LIMIT_MS / 1000}s`);
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    expect(errors, "uncaught errors, or an app that would not quit").toEqual([]);
  },
});

export { expect };
