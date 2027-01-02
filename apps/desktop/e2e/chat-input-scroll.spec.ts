import { expect, test } from "./drift";

test.skip(process.platform === "win32", "the fake CLI is POSIX only");

test("the wheel scrolls a long chat message instead of panning the board", async ({ drift }) => {
  const { page } = await drift.launch();
  await page.click("[data-nav=projects]");
  await page.locator(".claude-proj-other").click();
  const row = page.locator(":has(> .claude-proj-actions)", { has: page.getByText("proj", { exact: true }) });
  await row.hover();
  await row.locator(".claude-proj-action").first().click();
  await page.getByRole("menuitem", { name: "Claude", exact: true }).click();
  const card = page.locator(".board-card-claude");
  const input = card.locator(".claude-chat-input");
  // The minimap can sit over the footer in this small window.
  await page.addStyleTag({ content: "[class*=minimap] { display: none !important; }" });

  await input.fill(Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\n"));
  await input.click();
  await input.evaluate((el) => (el.scrollTop = 0));
  // Let the camera finish centering before measuring it.
  await page.waitForTimeout(500);
  const before = await card.boundingBox();

  await input.hover();
  await page.mouse.wheel(0, 120);
  await expect.poll(() => input.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await card.boundingBox()).toEqual(before);
});
