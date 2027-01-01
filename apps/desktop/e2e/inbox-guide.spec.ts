import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import { expect, test } from "./drift";

/** Just enough socket.io for the app to go online, plus empty channel folders. Accepts only the token "good". */
async function fakeInboxServer() {
  const http = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end("[]");
  });
  const wss = new WebSocketServer({ noServer: true });
  http.on("upgrade", (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.send(`0${JSON.stringify({ sid: "e", upgrades: [], pingInterval: 25000, pingTimeout: 20000, maxPayload: 1e6 })}`);
      ws.on("message", (raw) => {
        const m = String(raw);
        if (m.startsWith("40")) {
          const ok = req.headers.authorization === "Bearer good";
          ws.send(ok ? '40{"sid":"s"}' : '44{"message":"unauthorized"}');
        }
        const ack = /^42(\d+)\[/.exec(m);
        if (ack) ws.send(`43${ack[1]}[{"items":[]}]`);
      });
    });
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    close: () => { wss.clients.forEach((c) => c.terminate()); http.close(); },
  };
}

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

  await stage.locator("[data-ibg-start]").click();
  const pane = page.locator("#settings-inbox");
  await expect(pane.locator("[data-s-all]")).toBeHidden();
  await shot("wizard-1");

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

test("the wizard connects, takes a name and channels, and opens the inbox", async ({ drift }) => {
  const server = await fakeInboxServer();
  try {
    const { page } = await drift.launch();
    const shot = async (name: string) => {
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
    };
    await page.evaluate(() => document.querySelector<HTMLElement>('.rail-btn[data-nav="inbox"]')?.click());
    await page.locator("#inbox-stage [data-ibg-start]").click();
    const pane = page.locator("#settings-inbox");

    await pane.locator("[data-w-url]").fill(server.url);
    await pane.locator("[data-w-token]").fill("bad");
    await pane.locator("[data-w-connect]").click();
    await expect(pane.locator("[data-w-err]")).toContainText("토큰이 맞지 않습니다");
    await pane.locator("[data-w-token]").fill("good");
    await pane.locator("[data-w-connect]").click();

    await expect(pane).toContainText("서버에 연결됐습니다");
    await expect(pane.locator("[data-w-next]")).toBeDisabled();
    await pane.locator("[data-w-name]").fill("홍길동(AOS)");
    await pane.locator('[data-w-ch="aos"]').click();
    await shot("wizard-2");
    await pane.locator("[data-w-next]").click();
    await expect(pane).toContainText("이제 지시서를 받을 수 있습니다");
    await shot("wizard-3");

    await pane.locator("[data-w-open]").click();
    await expect(pane).toBeHidden();
    const list = page.locator("#inbox-list-host");
    await expect(list).toContainText("연결됨 · aos 받는 중");
    await expect(list.locator(".ibg-sample")).toHaveCount(0);
    await expect(page.locator("#inbox-stage")).toBeHidden();

    // Connected once: settings show everything again, filled in.
    await page.locator('.rail-btn[data-nav="settings"]').click();
    await page.locator('[data-settings-cat="inbox"]').click();
    await expect(pane.locator("[data-s-name]")).toHaveValue("홍길동(AOS)");
  } finally {
    server.close();
  }
});
