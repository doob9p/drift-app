import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { io } from "socket.io-client";
import { SOCKET_PATH, startInboxServer } from "../../../packages/inbox-server/src/server";
import { expect, test } from "./drift";

test("the inbox explains itself and walks through connecting when no server is set", async ({ drift }) => {
  const { page } = await drift.launch();
  const shot = async (name: string) => {
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
  };
  // The rail may keep the inbox behind its "…" menu.
  await page.evaluate(() => document.querySelector<HTMLElement>('.rail-btn[data-nav="inbox"]')?.click());

  const stage = page.locator("#inbox-stage");
  await expect(stage).toContainText("Claude에게 바로 맡기세요");
  await expect(page.locator("#inbox-list-host .ibg-sample")).toHaveCount(3);
  await expect(page.locator("#app-splash")).toBeHidden();
  await shot("intro");

  await stage.locator("[data-ibg-usage]").click();
  const usage = page.locator("[data-ibg-usage-modal]");
  await expect(usage).toContainText("팀과 이렇게 쓰세요");
  await shot("usage");
  await page.keyboard.press("Escape");
  await expect(usage).toHaveCount(0);
  await expect(stage).toBeVisible();

  // Making a server: the address typed there is carried into the wizard.
  await stage.locator("[data-ibg-server]").click();
  const setup = page.locator('[data-ibg-dialog="server"]');
  await shot("server");
  await setup.locator('[data-place="cloud"]').click();
  await setup.locator("[data-domain]").fill("inbox.example.com");
  await setup.locator("summary").click();
  await expect(setup.locator("[data-cmd]")).toContainText("--from inbox.example.com");
  await shot("server-cloud");
  await setup.locator("[data-done]").click();
  await expect(page.locator("#settings-inbox [data-w-url]")).toHaveValue("https://inbox.example.com");
  await page.locator('.rail-btn[data-nav="settings"]').evaluate((el: HTMLElement) => el.click());

  await stage.locator("[data-ibg-start]").click();
  const pane = page.locator("#settings-inbox");
  await expect(pane.locator("[data-s-all]")).toBeHidden();
  await shot("wizard-1");

  await pane.locator("[data-w-url]").fill("");
  await pane.locator("[data-w-connect]").click();
  await expect(pane.locator("[data-w-err]")).toContainText("https://");

  // Nothing listens here: the message says what to check, and the wizard stays.
  await pane.locator("[data-w-url]").fill("http://127.0.0.1:9");
  await pane.locator("[data-w-token]").fill("x");
  await pane.locator("[data-w-connect]").click();
  await expect(pane.locator("[data-w-err]")).toContainText("VPN");
  await expect(pane.locator("[data-w-connect]")).toBeEnabled();
  await shot("wizard-error");

  await pane.locator("[data-w-all]").click();
  await expect(pane.locator("[data-s-all]")).toBeVisible();
  await expect(pane.locator("[data-s-name]")).toBeVisible();
});

test("the wizard connects, takes a name and channels, and receives a brief", async ({ drift }) => {
  const token = "e2e-token-0123456789";
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "drift-inbox-e2e-"));
  const server = await startInboxServer({ dataDir, token, port: 0, host: "127.0.0.1" });
  const url = `http://127.0.0.1:${server.port}`;
  const mate = io(url, { path: SOCKET_PATH, transports: ["websocket"], extraHeaders: { Authorization: `Bearer ${token}` } });
  try {
    const { page } = await drift.launch();
    const shot = async (name: string) => {
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
    };
    await page.evaluate(() => document.querySelector<HTMLElement>('.rail-btn[data-nav="inbox"]')?.click());
    await page.locator("#inbox-stage [data-ibg-start]").click();
    const pane = page.locator("#settings-inbox");

    await pane.locator("[data-w-url]").fill(url);
    await pane.locator("[data-w-token]").fill("bad");
    await pane.locator("[data-w-connect]").click();
    await expect(pane.locator("[data-w-err]")).toContainText("토큰이 맞지 않습니다");
    await pane.locator("[data-w-token]").fill(token);
    await pane.locator("[data-w-connect]").click();

    await expect(pane).toContainText("서버에 연결됐습니다");
    await expect(pane.locator("[data-w-next]")).toBeDisabled();
    await pane.locator("[data-w-name]").fill("홍길동(AOS)");
    await pane.locator('[data-w-ch="aos"]').click();
    await shot("wizard-2");
    await pane.locator("[data-w-next]").click();
    await expect(pane).toContainText("이제 지시서를 받을 수 있습니다");
    await shot("wizard-3");

    await pane.locator("[data-w-invite]").click();
    const invite = page.locator('[data-ibg-dialog="invite"]');
    await expect(invite).toContainText(url);
    await expect(invite).not.toContainText(token);
    await shot("invite");
    await page.keyboard.press("Escape");
    await expect(pane).toBeVisible();

    await pane.locator("[data-w-open]").click();
    await expect(pane).toBeHidden();
    const list = page.locator("#inbox-list-host");
    await expect(list).toContainText("연결됨 · aos 받는 중");
    await expect(list.locator(".ibg-sample")).toHaveCount(0);
    await expect(page.locator("#inbox-stage")).toBeHidden();

    // A teammate's brief arrives by itself and can be read.
    await mate.emitWithAck("upload", { channel: "aos", name: "push.md", text: "# 알림 권한 안내\n\n본문입니다", from: "김팀장" });
    const row = list.locator(".ib-row", { hasText: "알림 권한 안내" });
    await expect(row).toContainText("김팀장");
    await row.click();
    await expect(page.locator("#inbox-stage")).toContainText("본문입니다");

    // Connected once: settings show everything again, filled in.
    await page.locator('.rail-btn[data-nav="settings"]').click();
    await page.locator('[data-settings-cat="inbox"]').click();
    await expect(pane.locator("[data-s-name]")).toHaveValue("홍길동(AOS)");
  } finally {
    mate.close();
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("asking Claude to install the server opens a card that gets the request", async ({ drift }) => {
  const { page } = await drift.launch();
  await page.evaluate(() => document.querySelector<HTMLElement>('.rail-btn[data-nav="inbox"]')?.click());
  await page.locator("#inbox-stage [data-ibg-server]").click();
  await page.locator('[data-ibg-dialog="server"] [data-claude]').click();
  await expect(page.locator(".board-card-claude")).toHaveCount(1);
  await expect(page.locator(".board-card-claude")).toContainText("수신함 서버 설치");
});
