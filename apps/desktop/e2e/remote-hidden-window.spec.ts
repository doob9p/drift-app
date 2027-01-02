import { expect, test } from "./drift";

test.skip(process.platform === "win32", "the fake CLI is POSIX only");

test("a session asked for from the phone answers while the Mac's window is hidden", async ({ drift }) => {
  const { app, page } = await drift.launch();
  // Hidden, covered or locked, the page gets no animation frames. Playwright keeps
  // frames coming even to a hidden window, so stop them here.
  await page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
  });

  // What the phone's "new session" sends to the board (requestSessionCard).
  const answer = await app.evaluate(
    ({ BrowserWindow, ipcMain }, cwd) =>
      new Promise<unknown>((resolve) => {
        const timer = setTimeout(() => resolve("no answer"), 10_000);
        ipcMain.on("claude:mcp-created", (_e, msg) => {
          if (msg.reqId !== "e2e") return;
          clearTimeout(timer);
          resolve(msg.result);
        });
        BrowserWindow.getAllWindows()[0]!.webContents.send("claude:mcp-create", {
          reqId: "e2e",
          sourceCardId: "",
          cwd,
          title: "proj",
          prompt: "",
        });
      }),
    drift.project
  );
  await expect(page.locator(".board-card-claude")).toHaveCount(1);
  expect(answer).toEqual({ cardId: expect.any(String) });
});
