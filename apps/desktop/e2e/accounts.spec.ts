import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "./drift";

test("settings shows who each CLI is signed in as and opens a terminal to sign in", async ({ drift }) => {
  const fake = (name: string, script: string) => {
    const file = path.join(drift.home, ".local", "bin", name);
    writeFileSync(file, `#!/bin/sh\n${script}\nexit 0\n`);
    chmodSync(file, 0o755);
  };
  fake(
    "claude",
    `[ "$1 $2" = "auth status" ] && echo '{"loggedIn":true,"authMethod":"claude.ai","email":"a@example.com","subscriptionType":"max"}'`
  );
  fake("codex", `[ "$1 $2" = "login status" ] && echo "Not logged in" >&2`);

  const { page } = await drift.launch();
  await page.locator('.rail-btn[data-nav="settings"]').click();
  await page.locator('[data-settings-cat="accounts"]').click();

  const pane = page.locator("#settings-accounts");
  await expect(pane).toContainText("a@example.com");
  await expect(pane).toContainText("Max");
  await expect(pane.locator('[data-account="codex"][data-action="login"]')).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  await pane.locator('[data-account="codex"][data-action="login"]').click();
  await expect(pane).toBeHidden();
  await expect(page.locator(".board-card-terminal")).toHaveCount(2);
});

test("shows what is left in each usage window of a signed-in account", async ({ drift }) => {
  const codex = path.join(drift.home, ".local", "bin", "codex");
  writeFileSync(codex, `#!/bin/sh\n[ "$1 $2" = "login status" ] && echo "Logged in using ChatGPT" >&2\nexit 0\n`);
  chmodSync(codex, 0o755);
  const day = path.join(drift.home, ".codex", "sessions", "2026", "01", "01");
  mkdirSync(day, { recursive: true });
  const resets = Math.floor(Date.now() / 1000) + 3600;
  writeFileSync(
    path.join(day, "rollout-test.jsonl"),
    `${JSON.stringify({
      payload: {
        type: "token_count",
        rate_limits: {
          primary: { used_percent: 10, window_minutes: 300, resets_at: resets },
          secondary: { used_percent: 35, window_minutes: 10080, resets_at: resets + 86400 },
        },
      },
    })}\n`
  );

  const { page } = await drift.launch();
  await page.locator('.rail-btn[data-nav="settings"]').click();
  await page.locator('[data-settings-cat="accounts"]').click();

  const pane = page.locator("#settings-accounts");
  await expect(pane).toContainText("90% 남음");
  await expect(pane).toContainText("65% 남음");

  // Signing out sits behind the account menu.
  const logout = pane.locator('[data-account="codex"][data-action="logout"]');
  await expect(logout).toBeHidden();
  await pane.getByLabel("계정 메뉴").last().click();
  await expect(logout).toBeVisible();
  if (process.env.SHOT_USAGE) await page.screenshot({ path: process.env.SHOT_USAGE });
});

// Started from the Dock the app gets a bare PATH; nvm and the like are only on the login shell's.
test("finds a CLI that only the login shell has on its PATH, after Check again", async ({ drift }) => {
  const bin = path.join(drift.home, "tools", "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(drift.home, ".zshrc"), `export PATH="${bin}:/usr/bin:/bin"\n`);

  const { page } = await drift.launch({ PATH: "/usr/bin:/bin:/usr/sbin:/sbin", SHELL: "/bin/zsh" });
  await page.locator('.rail-btn[data-nav="settings"]').click();
  await page.locator('[data-settings-cat="accounts"]').click();
  const recheck = page.locator('#settings-accounts [data-account="codex"][data-action="recheck"]');
  test.skip(await recheck.waitFor({ timeout: 5000 }).then(() => false, () => true), "a system-wide codex is installed");

  await recheck.click();
  await expect(page.locator("#toast-host")).toContainText("Codex");

  const codex = path.join(bin, "codex");
  writeFileSync(codex, `#!/bin/sh\n[ "$1 $2" = "login status" ] && echo "Not logged in" >&2\nexit 0\n`);
  chmodSync(codex, 0o755);
  await recheck.click();
  await expect(page.locator('#settings-accounts [data-account="codex"][data-action="login"]')).toBeVisible();
});
