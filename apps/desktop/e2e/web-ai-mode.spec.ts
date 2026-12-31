import { expect, test } from "./drift";

test("the web card's AI menu picks how far Claude may go", async ({ drift }) => {
  const { page } = await drift.launch();
  await page.click("#btn-board-add");
  await page.fill("#board-add-input", "http://localhost:9/admin");
  await page.press("#board-add-input", "Enter");
  const card = page.locator(".board-card-web");
  const bot = card.locator(".board-card-web-ai");
  const caret = card.locator(".board-card-web-ai-mode");
  const item = (mode: string) => page.locator(`.board-overflow-menu [data-mode=${mode}]`);
  await page.addStyleTag({ content: "[class*=minimap] { display: none !important; }" });

  await caret.click();
  await expect(item("off")).toHaveAttribute("aria-checked", "true");
  await item("noAsk").click();
  await expect(bot).toHaveAttribute("aria-pressed", "true");
  await expect(caret).toHaveClass(/is-no-ask/);

  await caret.click();
  await expect(item("noAsk")).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: test.info().outputPath("web-ai-mode.png"), animations: "disabled" });
  await caret.click();
  await expect(page.locator(".board-overflow-menu")).toHaveCount(0);

  // Turning the bot off and on again goes back to asking.
  await bot.click();
  await bot.click();
  await expect(caret).not.toHaveClass(/is-no-ask/);
  await caret.click();
  await expect(item("ask")).toHaveAttribute("aria-checked", "true");
});

test("turning the bot off removes the line to the Claude card", async ({ drift }) => {
  test.skip(process.platform === "win32", "the fake CLI is POSIX only");
  const { page } = await drift.launch();
  await page.addStyleTag({ content: "[class*=minimap] { display: none !important; }" });
  await page.click("[data-nav=projects]");
  await page.locator(".claude-proj-other").click();
  const row = page.locator(":has(> .claude-proj-actions)", { has: page.getByText("proj", { exact: true }) });
  await row.hover();
  await row.locator(".claude-proj-action").first().click();
  await page.getByRole("menuitem", { name: "Claude", exact: true }).click();
  await page.click("#btn-board-add");
  await page.fill("#board-add-input", "http://localhost:9/admin");
  await page.press("#board-add-input", "Enter");
  const bot = page.locator(".board-card-web .board-card-web-ai");
  const line = page.locator(".board-link-dot.is-web");

  // The two cards overlap in this small window, so hand the drag over directly.
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await bot.dispatchEvent("dragstart", { dataTransfer });
  await page.locator(".board-card-claude .claude-chat-input").dispatchEvent("drop", { dataTransfer });
  await expect(bot).toHaveAttribute("aria-pressed", "true");
  await expect(line).not.toHaveCount(0);
  await bot.dispatchEvent("click");
  await expect(line).toHaveCount(0);
});
