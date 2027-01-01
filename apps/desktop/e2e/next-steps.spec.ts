import { expect, test } from "./drift";

test.skip(process.platform === "win32", "the fake CLI is POSIX only");

test("next-step suggestions hang under the card without resizing it", async ({ drift }) => {
  const { app, page } = await drift.launch();
  await page.click("[data-nav=projects]");
  await page.locator(".claude-proj-other").click();
  const row = page.locator(":has(> .claude-proj-actions)", { has: page.getByText("proj", { exact: true }) });
  await row.hover();
  await row.locator(".claude-proj-action").first().click();
  await page.getByRole("menuitem", { name: "Claude", exact: true }).click();
  const card = page.locator(".board-card-claude");
  await expect(card).toHaveCount(1);
  const term = card.locator("[data-term-host]");
  const height = async () => (await term.boundingBox())!.height;
  await page.waitForTimeout(1_000);
  const before = await height();

  const cardId = await card.getAttribute("data-card-id");
  await app.evaluate(({ BrowserWindow }, id) => {
    const pick = (name: string, main: boolean) => ({
      flowId: name, name, stage: "deploy", reason: { kind: "verify" }, lastOk: true, main,
    });
    BrowserWindow.getAllWindows()[0].webContents.send("claude:next-steps", {
      cardId: id,
      picks: [pick("[DEV] frontend deploy", true), pick("[DEV] api deploy", false), pick("[DEV] e2e", false)],
    });
  }, cardId);

  const dock = card.locator("[data-claude-next]");
  await expect(dock.locator(".claude-next-pick")).toHaveCount(3);
  expect(await height()).toBe(before);
  const cardBox = (await card.boundingBox())!;
  const dockBox = (await dock.boundingBox())!;
  expect(dockBox.y).toBeGreaterThanOrEqual(cardBox.y + cardBox.height - 2);
  // A short window (CI) leaves the row below the fold. Pan like a user does, with
  // the wheel over the empty board: the board undoes any DOM scrolling.
  const board = (await page.locator("#board-viewport").boundingBox())!;
  const below = dockBox.y + dockBox.height + 20 - (board.y + board.height);
  if (below > 0) {
    await page.mouse.move(board.x + 12, board.y + board.height / 2);
    await page.mouse.wheel(0, below);
  }
  // Hit-testable, so it is really painted outside the card rather than clipped.
  await expect
    .poll(() =>
      dock.locator(".claude-next-pick").first().evaluate((x) => {
        const r = x.getBoundingClientRect();
        return x.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })
    )
    .toBe(true);
  await page.screenshot({ path: test.info().outputPath("next-steps.png") });

  // The minimap can sit over the ✕ in this small window.
  await dock.locator(".claude-next-x").dispatchEvent("click");
  await expect(dock).toBeHidden();
});
