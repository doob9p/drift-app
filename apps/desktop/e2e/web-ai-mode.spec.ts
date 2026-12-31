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
