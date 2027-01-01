import { _electron, expect, test as base, type ElectronApplication, type Page } from "@playwright/test";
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

export const test = base.extend<{ drift: Drift }>({
  drift: async ({}, use) => {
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

    const apps: ElectronApplication[] = [];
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
        apps.push(app);
        started(app);
        const page = await app.firstWindow();
        page.on("pageerror", (err) => errors.push(err.message));
        // The first terminal appearing means the renderer finished starting.
        await expect(page.locator(".board-card-terminal .xterm-rows").first()).toContainText(/\S/);
        return { app, page };
      },
    });
    for (const app of apps) await app.close().catch(() => undefined);
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    expect(errors, "uncaught errors in the window").toEqual([]);
  },
});

export { expect };
