import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "./drift";

test.skip(process.platform === "win32", "the fake CLI is POSIX only");

/** A fake CLI that draws `screen` in place of its input box and keeps every key it gets. */
const fakeCli = (screen: string[]) => `#!/bin/sh
[ "$1" = "--version" ] && { echo "2.0.0 (Claude Code)"; exit 0; }
[ "$1" = "mcp" ] && exit 0
stty raw -echo
printf '${screen.map((l) => `\\r\\n${l}`).join("")}\\r\\n'
exec cat >> "$HOME/typed"
`;

const RULE = "─".repeat(50);

async function openCard(drift: { home: string; launch: () => Promise<{ page: Page }> }, screen: string[]) {
  const cli = path.join(drift.home, ".local", "bin", "claude");
  writeFileSync(cli, fakeCli(screen));
  chmodSync(cli, 0o755);
  const log = path.join(drift.home, "typed");
  // Drift also asks the CLI for its model list; only keys count here.
  const typed = () =>
    (existsSync(log) ? readFileSync(log, "utf8") : "").replace(/\{"type":"control_request"[^\n]*\n?/g, "");
  const { page } = await drift.launch();
  await page.click("[data-nav=projects]");
  await page.locator(".claude-proj-other").click();
  const row = page.locator(":has(> .claude-proj-actions)", { has: page.getByText("proj", { exact: true }) });
  await row.hover();
  await row.locator(".claude-proj-action").first().click();
  await page.getByRole("menuitem", { name: "Claude", exact: true }).click();
  await page.addStyleTag({ content: "[class*=minimap] { display: none !important; }" });
  return { card: page.locator(".board-card-claude"), typed };
}

test("a numbered CLI menu is answered from the chat view", async ({ drift }) => {
  const { card, typed } = await openCard(drift, [
    RULE,
    " Switch model?",
    " Your next response will be slower and use more tokens",
    "",
    " ❯ 1. Yes, switch to Sonnet 5.6",
    "   2. No, go back",
    "",
    " enter to confirm · esc to cancel",
  ]);
  const choice = card.locator(".claude-chat-cli-menu");
  await expect(choice).toBeVisible();
  await expect(choice.locator("strong")).toHaveText("Switch model?");
  await expect(card.locator(".claude-chat-notice")).toBeHidden();
  await card.screenshot({ path: test.info().outputPath("chat-menu.png"), animations: "disabled" });
  await choice.getByRole("button", { name: "Yes, switch to Sonnet 5.6" }).click();
  await expect.poll(typed).toBe("\r");
});

test("any other CLI dialog is shown with its keys", async ({ drift }) => {
  const { card, typed } = await openCard(drift, [
    RULE,
    " New MCP servers found in .mcp.json",
    "",
    " ❯ ◉ github",
    "   ◯ linear",
    "",
    " Space to toggle · Enter to confirm · Esc to reject all",
  ]);
  const screen = card.locator(".claude-chat-screen");
  await expect(screen).toBeVisible();
  await expect(screen.locator("pre")).toContainText("◯ linear");
  await expect(card.locator(".claude-chat-cli-menu")).toBeHidden();
  await card.screenshot({ path: test.info().outputPath("chat-dialog.png"), animations: "disabled" });
  await screen.getByRole("button", { name: "↓" }).click();
  await screen.getByRole("button", { name: "Space" }).click();
  await screen.locator(".claude-chat-screen-input").fill("abc");
  await screen.locator(".claude-chat-screen-input").press("Enter");
  await expect.poll(typed).toBe("\x1b[B abc\r");
});
