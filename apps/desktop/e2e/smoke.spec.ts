import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "./drift";

test.skip(process.platform === "win32", "the shell commands and fake CLI are POSIX only");

test("starts with one terminal card", async ({ drift }) => {
  const { page } = await drift.launch();
  await expect(page.locator(".board-card-terminal")).toHaveCount(1);
  await expect(page.locator("#btn-local")).toBeVisible();
});

test("runs a command in a terminal card", async ({ drift }) => {
  const { page } = await drift.launch();
  const card = page.locator(".board-card-terminal");
  await card.locator(".xterm-screen").click();
  await page.keyboard.type("echo drift-$((40+2))");
  await page.keyboard.press("Enter");
  await expect(card.locator(".xterm-rows")).toContainText("drift-42");
});

test("restores the board after a restart", async ({ drift }) => {
  const first = await drift.launch();
  await first.page.click("#btn-local");
  await expect(first.page.locator(".board-card-terminal")).toHaveCount(2);
  // The board is saved shortly after a change.
  await first.page.waitForTimeout(1_500);
  await first.app.close();

  const second = await drift.launch();
  await expect(second.page.locator(".board-card-terminal")).toHaveCount(2);
});

test("opens a file, edits it and saves", async ({ drift }) => {
  const { page } = await drift.launch();
  await page.click("[data-nav=files]");
  await page.locator('.fs-row[data-kind="file"][data-path$="notes.txt"]').dblclick();
  const editor = page.locator(".cm-content");
  await expect(editor).toContainText("hello");
  await editor.locator(".cm-line").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" drift");
  await page.keyboard.press("ControlOrMeta+s");
  await expect
    .poll(() => readFileSync(path.join(drift.home, "notes.txt"), "utf8"))
    .toBe("hello drift\n");
});

test("opens the MCP window for a project folder", async ({ drift }) => {
  const { page } = await drift.launch();
  await page.click("[data-nav=projects]");
  await page.locator(".claude-proj-other").click();
  // The row's buttons show on hover.
  const row = page.locator(":has(> .claude-proj-actions)", { has: page.getByText("proj", { exact: true }) });
  await row.hover();
  await row.locator(".claude-proj-action[aria-haspopup=menu]").last().click();
  await page.locator(".claude-proj-menu").getByText("MCP").click();
  const dialog = page.locator(".modal-claude-mcp");
  await expect(dialog.locator(".mcp-row", { hasText: "demo" })).toBeVisible();
  await expect(dialog.locator(".mcp-row", { hasText: "drift" })).toBeVisible();
});
