import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "./drift";

test.skip(process.platform === "win32", "the fake CLI is POSIX only");

/** An input box on screen, and everything typed into it kept in a file. */
const FAKE_CLI = `#!/bin/sh
[ "$1" = "--version" ] && { echo "2.0.0 (Claude Code)"; exit 0; }
[ "$1" = "mcp" ] && exit 0
stty raw -echo
printf '\\r\\n❯ \\r\\n'
exec cat >> "$HOME/typed"
`;

test("messages written while the CLI works wait, and can be cancelled or run now", async ({ drift }) => {
  const cli = path.join(drift.home, ".local", "bin", "claude");
  writeFileSync(cli, FAKE_CLI);
  chmodSync(cli, 0o755);
  const log = path.join(drift.home, "typed");
  const typed = () => (existsSync(log) ? readFileSync(log, "utf8") : "");

  const { app, page } = await drift.launch();
  await page.click("[data-nav=projects]");
  await page.locator(".claude-proj-other").click();
  const row = page.locator(":has(> .claude-proj-actions)", { has: page.getByText("proj", { exact: true }) });
  await row.hover();
  await row.locator(".claude-proj-action").first().click();
  await page.getByRole("menuitem", { name: "Claude", exact: true }).click();
  const card = page.locator(".board-card-claude");
  const input = card.locator(".claude-chat-input");
  const queued = card.locator(".claude-chat-queued");
  const stop = card.locator(".claude-chat-working .claude-chat-halt");
  await expect(input).toBeVisible();
  await page.addStyleTag({ content: "[class*=minimap] { display: none !important; }" });

  const cardId = (await card.getAttribute("data-card-id"))!;
  const hook = (event: string, status: string) =>
    app.evaluate(
      ({ BrowserWindow }, payload) => BrowserWindow.getAllWindows()[0]!.webContents.send("claude:hook", payload),
      { cardId, event, status, raw: {} }
    );
  const say = async (text: string) => {
    await input.fill(text);
    await input.press("Enter");
  };

  await hook("UserPromptSubmit", "running");
  await expect(stop).toBeVisible();
  await say("first-queued");
  await say("second-queued");
  await expect(queued).toHaveCount(2);
  await card.screenshot({ path: test.info().outputPath("chat-queue.png"), animations: "disabled" });
  await queued.filter({ hasText: "second-queued" }).locator(".claude-chat-unqueue").click();
  await expect(queued).toHaveCount(1);
  expect(typed()).not.toContain("queued");

  // The turn ends: the waiting message goes out by itself.
  await hook("Stop", "done");
  await expect.poll(typed).toContain("first-queued");
  await expect(queued).toHaveCount(0);
  expect(typed()).not.toContain("second-queued");

  // Stopped: what was waiting stays until asked for.
  await hook("UserPromptSubmit", "running");
  await say("kept-after-stop");
  await stop.click();
  await expect.poll(typed).toContain("\x1b");
  await page.waitForTimeout(1500);
  await expect(queued).toHaveCount(1);
  expect(typed()).not.toContain("kept-after-stop");
  await queued.locator(".claude-chat-run-now").click();
  await expect.poll(typed).toContain("kept-after-stop");

  // ⌘⏎ cancels the running turn, then sends.
  await hook("UserPromptSubmit", "running");
  const before = typed().length;
  await input.fill("urgent-one");
  await input.press("Meta+Enter");
  await expect.poll(typed).toContain("urgent-one");
  const since = typed().slice(before);
  expect(since.indexOf("\x1b")).toBeLessThan(since.indexOf("urgent-one"));
});
