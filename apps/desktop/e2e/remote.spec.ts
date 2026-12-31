import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "./drift";

test.skip(process.platform === "win32", "the shell commands and fake CLI are POSIX only");

test("a paired phone sees a card, answers its approval and types into it", async ({ drift }) => {
  process.env.DRIFT_REMOTE_HOST = "127.0.0.1";
  // The card here is a bare shell standing in for an agent CLI, so it has to
  // understand bracketed paste like one. macOS's bash 3.2 (CI runners) does not.
  const shell = process.env.SHELL;
  process.env.SHELL = "/bin/zsh";
  const { app, page } = await drift.launch();
  process.env.SHELL = shell;
  delete process.env.DRIFT_REMOTE_HOST;

  // Settings → Remote access: turn on, show the QR.
  await page.click('.rail-btn[data-nav="settings"]');
  await page.click('[data-settings-cat="remote"]');
  // The checkbox itself is transparent: the track is what the user sees.
  await expect(page.locator("#settings-remote .settings-switch-track")).toBeVisible();
  await page.check("#settings-remote-enabled");
  await page.screenshot({ path: "test-results/remote-settings-empty.png" });

  // "Connect a phone", access only: what to set up, then the QR.
  const wizard = page.locator(".remote-wizard");
  const next = wizard.locator("footer .primary");
  const openQr = async (shot = "") => {
    await page.click("#settings-remote-connect");
    if (shot) await page.screenshot({ path: `${shot}-type.png` });
    await wizard.locator(".remote-pick").nth(1).click();
    await next.click();
    if (shot) await page.screenshot({ path: `${shot}-tailscale.png` });
    await next.click();
    await expect(wizard.locator(".remote-qr img")).toBeVisible();
    if (shot) await page.screenshot({ path: `${shot}-qr.png` });
    return wizard.locator(".remote-qr img").getAttribute("data-url");
  };

  // The notification path, as far as it goes without a certificate.
  await page.click("#settings-remote-connect");
  await next.click();
  await next.click();
  await expect(wizard.locator(".remote-browser")).toBeVisible();
  await expect(next).toBeDisabled();
  await page.screenshot({ path: "test-results/remote-wizard-https.png" });
  // Esc closes only this window, not Settings behind it.
  await page.keyboard.press("Escape");
  await expect(wizard).toHaveCount(0);
  await expect(page.locator("#settings-remote-connect")).toBeVisible();

  const link = await openQr("test-results/remote-wizard");
  expect(link).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#code=/);

  // A saved conversation for the card to resume.
  const sessionId = "11111111-2222-4333-8444-555555555555";
  const transcripts = path.join(drift.home, ".claude", "projects", drift.project.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(transcripts, { recursive: true });
  const line = (type: "user" | "assistant", content: unknown, n: number) =>
    JSON.stringify({ type, uuid: `u${n}`, timestamp: new Date().toISOString(), cwd: drift.project, message: { role: type, content } });
  writeFileSync(
    path.join(transcripts, `${sessionId}.jsonl`),
    `${line("user", "테스트 돌려줘", 1)}\n${line("assistant", [{ type: "text", text: "**통과**했습니다 <img src=x onerror=alert(1)>" }], 2)}\n`
  );

  const card = await page.evaluate(
    (input) => window.cursorTerm.openClaude({ ...input, title: "원격 카드", cols: 80, rows: 24 }),
    { cwd: drift.project, sessionId }
  );
  if (!("cardId" in card)) throw new Error("the card did not open");

  // The "phone": a narrow window on the same link.
  const opening = app.waitForEvent("window");
  await app.evaluate(({ BrowserWindow }, url) => {
    const win = new BrowserWindow({ width: 390, height: 780, webPreferences: { sandbox: true } });
    void win.loadURL(url);
  }, link!);
  const phone = await opening;
  await phone.locator(".row", { hasText: "원격 카드" }).click();
  await expect(phone.locator("h1")).toHaveText("원격 카드");
  // The speaker is the agent's mascot, not the Drift logo.
  await expect(phone.locator(".who .crew-ch svg").first()).toBeVisible();
  await phone.screenshot({ path: "test-results/remote-phone-who.png" });
  // The keyboard goes away as in a messenger: tap the conversation, or swipe down on it.
  const box = phone.locator(".composer textarea");
  await box.focus();
  await phone.locator(".chat").click({ position: { x: 5, y: 5 } });
  await expect(box).not.toBeFocused();
  await box.focus();
  await phone.locator(".chat").evaluate((list) => {
    const at = (type: string, clientY: number) =>
      list.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: [new Touch({ identifier: 1, target: list, clientY })] }));
    at("touchstart", 100);
    at("touchmove", 200);
  });
  await expect(box).not.toBeFocused();

  // The window moves on by itself once the code is used.
  await expect(wizard.locator(".remote-check")).toBeVisible();
  await page.screenshot({ path: "test-results/remote-wizard-done.png" });
  await next.click();
  await expect(wizard).toHaveCount(0);
  await page.screenshot({ path: "test-results/remote-settings-device.png" });

  // Conversation is the first screen; HTML in it stays text.
  await expect(phone.locator(".msg.user")).toHaveText("테스트 돌려줘");
  await expect(phone.locator(".msg.assistant strong")).toHaveText("통과");
  await expect(phone.locator(".msg.assistant")).toContainText("<img src=x");
  await expect(phone.locator(".msg img")).toHaveCount(0);
  await phone.screenshot({ path: "test-results/remote-phone-chat.png" });

  // Under 16px iOS zooms the page when the text box takes focus.
  const size = await phone.locator(".composer textarea").evaluate((n) => parseFloat(getComputedStyle(n).fontSize));
  expect(size).toBeGreaterThanOrEqual(16);

  // Terminal: what the card's shell prints shows up on the phone.
  await phone.getByRole("button", { name: /^(터미널|Terminal)$/ }).click();
  await page.evaluate((tabId) => window.cursorTerm.writeTerminal(tabId, "echo remote-$((40+2))\r"), card.tabId);
  await expect(phone.locator(".term .xterm-rows")).toContainText("remote-42");

  // Approval: a permission request, as Claude Code's hook sends it.
  const dataDir = await app.evaluate(() => process.env.DRIFT_USER_DATA!);
  const settings = readFileSync(path.join(dataDir, "drift", "claude-hooks", `${card.cardId}.json`), "utf8");
  const hook = /http:\/\/127\.0\.0\.1:\d+\/hook\/[^"'\\\s]+\/prompt(?![-\w])/.exec(settings)![0];
  const decision = fetch(hook, {
    method: "POST",
    body: JSON.stringify({ tool_name: "Bash", tool_input: { command: "npm run remote-check" } }),
  }).then((r) => r.json());
  await expect(phone.locator(".prompt pre")).toHaveText("npm run remote-check");
  await phone.screenshot({ path: "test-results/remote-phone-prompt.png" });
  await phone.getByRole("button", { name: /^(허용|Allow)$/ }).click();
  expect(await decision).toMatchObject({ hookSpecificOutput: { decision: { behavior: "allow" } } });
  await expect(phone.locator(".prompt")).toHaveCount(0);

  // Input: the text box types into the card.
  await phone.locator(".composer textarea").fill("echo 폰에서-$((1+1))");
  await phone.getByRole("button", { name: /^(보내기|Send)$/ }).click();
  await expect(phone.locator(".term .xterm-rows")).toContainText("폰에서-2");
  await phone.screenshot({ path: "test-results/remote-phone-terminal.png" });

  // A photo: shrunk on the phone, typed into the card as a file path.
  await phone.locator('input[type="file"]').setInputFiles(path.resolve(__dirname, "../src/remote/public/mark.png"));
  await expect(phone.locator(".tray img")).toHaveCount(1);
  await phone.screenshot({ path: "test-results/remote-phone-photo.png" });
  await phone.locator(".composer textarea").fill("");
  await phone.getByRole("button", { name: /^(보내기|Send)$/ }).click();
  await expect(phone.locator(".tray img")).toHaveCount(0);
  await expect(phone.locator(".term .xterm-rows")).toContainText(".jpg");

  // A file pinned on the board can be read on the phone.
  const doc = path.join(drift.project, "plan.md");
  writeFileSync(doc, "# 배포 계획\n");
  await page.evaluate(
    (file) => window.cursorTerm.saveBoard({ cards: [{ id: "doc1", kind: "artifact", title: "plan.md", path: file }] }),
    doc
  );
  await phone.getByRole("button", { name: "Back" }).click();
  await phone.getByRole("button", { name: /^(문서|Documents)$/ }).click();
  await phone.locator(".row", { hasText: "plan.md" }).click();
  await expect(phone.locator("article h1")).toHaveText("배포 계획");
  await phone.screenshot({ path: "test-results/remote-phone-doc.png" });

  // Settings: without https on the Mac, the notification switch says why it is off.
  await phone.getByRole("button", { name: "Back" }).click();
  await phone.getByRole("button", { name: /^(설정|Settings)$/ }).click();
  await expect(phone.locator(".settings p")).toHaveText(/Mac|맥/);
  await expect(phone.locator(".setting input")).toBeDisabled();
  await phone.screenshot({ path: "test-results/remote-phone-settings.png" });
  await phone.getByRole("button", { name: "Back" }).click();
  await phone.locator(".row", { hasText: "원격 카드" }).click();

  // A new session from the phone: the card opens on the Mac and the phone lands in it.
  await phone.getByRole("button", { name: "Back" }).click();
  await phone.getByRole("button", { name: /^(대화|Chats)$/ }).click();
  await phone.screenshot({ path: "test-results/remote-phone-list.png" });
  const cards = await page.locator(".board-card-claude").count();
  await phone.getByRole("button", { name: /^(새 세션|New session)$/ }).click();
  await expect(phone.locator(".folders .row", { hasText: "proj" })).toBeVisible();
  await phone.screenshot({ path: "test-results/remote-phone-new.png" });
  // iOS keyboard: the page keeps its size and only the app is fitted to what is
  // visible (followKeyboard). The sheet has to stay above the keyboard too.
  await phone.locator(".panel input[type=search]").evaluate((input: HTMLInputElement) => {
    input.hidden = false; // too few folders here to show it by itself
    input.focus();
    document.getElementById("app")!.style.height = "420px";
  });
  await phone.screenshot({ path: "test-results/remote-phone-new-keyboard.png" });
  const panel = (await phone.locator(".sheet-back .panel").boundingBox())!;
  expect(panel.y + panel.height).toBeLessThanOrEqual(420);
  await expect(phone.locator(".folders .row", { hasText: "proj" })).toBeInViewport({ ratio: 1 });
  await phone.evaluate(() => (document.getElementById("app")!.style.height = ""));
  await phone.locator(".folders .row", { hasText: "proj" }).click();
  await expect(page.locator(".board-card-claude")).toHaveCount(cards + 1);
  await expect(phone.locator(".composer textarea")).toBeVisible();
  await expect(phone.locator("h1")).toHaveText(/proj/);
  // The phone is told what the card's mascot wears on the Mac: the only card on
  // the board wears nothing (""), which is not the same as not being told.
  await expect
    .poll(() => phone.evaluate(async () => (await (await fetch("/api/state")).json()).cards.map((c: { look?: string }) => c.look)))
    .toContain("");

  // A second pairing by pasting the link, as a home-screen app has to.
  await phone.evaluate(() => fetch("/api/state"));
  await phone.context().clearCookies();
  await phone.reload();
  const second = await openQr();
  // Nothing pasted, or not a link: say so instead of doing nothing.
  await phone.locator(".pair button").click();
  await expect(phone.locator(".problem")).toHaveText(/링크|link/);
  await phone.locator(".pair input").fill("hello");
  await phone.locator(".pair button").click();
  await expect(phone.locator(".problem")).toBeVisible();
  await phone.locator(".pair input").fill(second!);
  await phone.locator(".pair button").click();
  await expect(phone.locator(".row", { hasText: "원격 카드" })).toBeVisible();
  await next.click();

  // Disconnecting on the Mac shuts the phone out.
  const revoke = page.locator("#settings-remote button", { hasText: /^(연결 해제|Disconnect)$/ });
  while (await revoke.count()) {
    const left = await revoke.count();
    await revoke.last().click();
    await expect(revoke).toHaveCount(left - 1);
  }
  await expect(phone.locator(".message")).toHaveText(/QR/);
  await phone.screenshot({ path: "test-results/remote-phone-pair.png" });
});
