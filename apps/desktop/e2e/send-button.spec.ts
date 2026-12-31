import { expect, test } from "./drift";

test.skip(process.platform === "win32", "the fake CLI is POSIX only");

test("the chat view's send button follows the message box", async ({ drift }) => {
  const { page } = await drift.launch();
  await page.click("[data-nav=projects]");
  await page.locator(".claude-proj-other").click();
  const row = page.locator(":has(> .claude-proj-actions)", { has: page.getByText("proj", { exact: true }) });
  await row.hover();
  await row.locator(".claude-proj-action").first().click();
  await page.getByRole("menuitem", { name: "Claude", exact: true }).click();
  const card = page.locator(".board-card-claude");
  const input = card.locator(".claude-chat-input");
  const send = card.locator("[data-claude-send]");

  await expect(send).toBeVisible();
  await expect(send).toBeDisabled();
  await input.fill("hello");
  await expect(send).toBeEnabled();
  // The minimap can sit over the footer in this small window.
  await page.addStyleTag({ content: "[class*=minimap] { display: none !important; }" });
  await card.screenshot({ path: test.info().outputPath("send-button.png"), animations: "disabled" });
  await input.fill("");
  await expect(send).toBeDisabled();
});
