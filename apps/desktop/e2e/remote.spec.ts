import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "./drift";

test.skip(process.platform === "win32", "the shell commands and fake CLI are POSIX only");

/** A one-page PDF with an unused object of `pad` bytes, so it spans several ranges. */
function paddedPdf(pad: number): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>",
    `<< /Length ${pad} >>\nstream\n${" ".repeat(pad)}\nendstream`,
  ];
  let out = "%PDF-1.7\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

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

  // A Flow Claude asks to run: the Mac puts up its dialog, and the phone can answer it and the approve step.
  const marker = path.join(drift.project, "flow-ran.txt");
  await page.evaluate(
    (file) =>
      window.cursorTerm.upsertFlow({
        name: "원격 배포",
        steps: [
          { id: "gate", kind: "approve", label: "올릴까요" },
          { id: "go", kind: "local", label: "배포", command: `echo done > '${file}'` },
        ],
      }),
    marker
  );
  // Watches the Mac's own dialog, to see that the phone's answer closes it.
  await app.evaluate(({ dialog }) => {
    const show = dialog.showMessageBox.bind(dialog) as (...args: unknown[]) => Promise<unknown>;
    const g = globalThis as { dialogs?: string[] };
    g.dialogs = [];
    dialog.showMessageBox = ((...args: unknown[]) => {
      g.dialogs!.push("open");
      return show(...args).finally(() => g.dialogs!.push("closed"));
    }) as typeof dialog.showMessageBox;
  });
  const mcp = JSON.parse(readFileSync(path.join(dataDir, "drift", "claude-hooks", `${card.cardId}.mcp.json`), "utf8"));
  const { DRIFT_HOOK_PORT: port, DRIFT_CARD_ID: key } = mcp.mcpServers.drift.env;
  const run = fetch(`http://127.0.0.1:${port}/mcp/${encodeURIComponent(key)}/flows`, {
    method: "POST",
    body: JSON.stringify({ tool: "flow_run", args: { flow: "원격 배포" } }),
  }).then((r) => r.json());
  await expect(phone.locator(".prompt pre")).toContainText("flow-ran.txt");
  await phone.screenshot({ path: "test-results/remote-phone-flow.png" });
  await phone.getByRole("button", { name: /^(허용|Allow)$/ }).click();
  expect(await run).toMatchObject({ result: expect.stringContaining("Started") });
  await expect.poll(() => app.evaluate(() => (globalThis as { dialogs?: string[] }).dialogs)).toEqual(["open", "closed"]);
  await expect(phone.locator(".prompt strong")).toContainText("올릴까요");
  expect(existsSync(marker)).toBe(false);
  await phone.getByRole("button", { name: /^(허용|Allow)$/ }).click();
  await expect.poll(() => existsSync(marker), { timeout: 20_000 }).toBe(true);
  await expect(phone.locator(".prompt")).toHaveCount(0);
  // The run stays as one line above the input until it is closed.
  await expect(phone.locator(".flow-bar.done")).toContainText("원격 배포");
  await phone.locator(".flow-bar .dismiss").click();
  await expect(phone.locator(".flow-bar")).toBeHidden();

  // Watching one go, and one fail.
  await page.evaluate(() =>
    window.cursorTerm.upsertFlow({
      name: "느린 배포",
      steps: [
        { id: "a", kind: "local", label: "업로드", command: "echo sending-files; sleep 60" },
        { id: "b", kind: "local", label: "재시작", command: "echo restarted" },
      ],
    })
  );
  await page.evaluate(() =>
    window.cursorTerm.upsertFlow({
      name: "깨지는 배포",
      steps: [{ id: "c", kind: "local", label: "서버 재시작", command: "echo process-not-found; false" }],
    })
  );
  const start = (flow: string) =>
    fetch(`http://127.0.0.1:${port}/mcp/${encodeURIComponent(key)}/flows`, {
      method: "POST",
      body: JSON.stringify({ tool: "flow_run", args: { flow } }),
    }).then((r) => r.json());
  const allow = phone.getByRole("button", { name: /^(허용|Allow)$/ });

  const slow = start("느린 배포");
  await allow.click();
  await slow;
  await expect(phone.locator(".flow-bar.running")).toContainText("업로드");
  await expect(phone.locator(".flow-bar")).toContainText("1/2");
  await phone.screenshot({ path: "test-results/remote-phone-flow-bar.png" });
  await phone.locator(".flow-bar .open").click();
  await expect(phone.locator(".panel.flow .flow-log")).toContainText("sending-files");
  await phone.screenshot({ path: "test-results/remote-phone-flow-sheet.png" });
  await phone.getByRole("button", { name: /^(중지|Stop)$/ }).click();
  await phone.getByRole("button", { name: /^(한 번 더 누르면 중지|Tap again to stop)$/ }).click();
  await expect(phone.locator(".flow-bar.aborted")).toBeVisible();
  await phone.locator(".sheet-back").click({ position: { x: 10, y: 10 } });
  await expect(phone.locator(".sheet-back")).toHaveCount(0);

  const broken = start("깨지는 배포");
  await allow.click();
  await broken;
  await expect(phone.locator(".flow-bar.error")).toContainText("서버 재시작");
  await phone.locator(".flow-bar .open").click();
  await expect(phone.locator(".flow-full .flow-log")).toContainText("process-not-found");
  await phone.screenshot({ path: "test-results/remote-phone-flow-failed.png" });
  // "Fix it" sends the card a message; caught here so the test shell does not run it.
  let asked = "";
  await phone.route("**/api/send", (route) => {
    asked = (route.request().postDataJSON() as { text: string }).text;
    return route.fulfill({ json: { ok: true } });
  });
  await phone.locator(".flow-full .flow-actions .primary").click();
  await expect(phone.locator(".flow-full")).toHaveCount(0);
  expect(asked).toContain("flow_status");
  expect(asked).toContain("서버 재시작");
  await phone.unroute("**/api/send");
  await phone.locator(".flow-bar .open").click();
  await phone.locator(".flow-full .flow-actions .plain").click();
  await expect(phone.locator(".flow-full")).toHaveCount(0);
  await expect(phone.locator(".flow-bar")).toBeHidden();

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
  await expect(phone.locator(".settings p", { hasText: /Mac|맥/ })).toBeVisible();
  await expect(phone.getByRole("switch", { name: /^(알림|Notifications)$/ })).toBeDisabled();
  await phone.screenshot({ path: "test-results/remote-phone-settings.png" });
  await phone.getByRole("button", { name: "Back" }).click();
  await phone.locator(".row", { hasText: "원격 카드" }).click();

  // A new session from the phone: the card opens on the Mac and the phone lands in it.
  await phone.getByRole("button", { name: "Back" }).click();
  await phone.getByRole("button", { name: /^(대화|Chats)$/ }).click();
  await phone.screenshot({ path: "test-results/remote-phone-list.png" });
  // Real documents on the board. The PDF is padded so it is read in several ranges.
  const board = path.join(path.dirname(drift.home), "data", "drift", "board.json");
  const pdfFile = path.join(drift.project, "plan.pdf");
  writeFileSync(pdfFile, paddedPdf(3 * 1024 * 1024));
  writeFileSync(path.join(drift.project, "cases.csv"), "a,b\n1,2\n");
  const saved = readFileSync(board, "utf8");
  const docCards = [
    { id: "doc-pdf", kind: "pdf", title: "plan", path: pdfFile },
    { id: "doc-sheet", kind: "sheet", title: "cases", path: path.join(drift.project, "cases.csv") },
  ];
  writeFileSync(board, JSON.stringify({ ...JSON.parse(saved), cards: [...JSON.parse(saved).cards.filter((c: { id: string }) => c.id !== "doc1"), ...docCards] }));
  await phone.getByRole("button", { name: /^(문서|Documents)$/ }).click();
  // Every document's badge is the same square: a file kind must not pick up the viewer's layout.
  await expect(phone.locator(".avatar.doc")).toHaveCount(2);
  for (const badge of await phone.locator(".avatar.doc").all()) expect((await badge.boundingBox())!.width).toBe(44);
  await phone.screenshot({ path: "test-results/remote-phone-docs.png" });
  const statuses: number[] = [];
  phone.on("response", (res) => res.url().includes("/api/doc?") && statuses.push(res.status()));
  await phone.locator(".row", { hasText: "plan" }).click();
  await expect(phone.locator(".pdf-page canvas").first()).toBeVisible();
  expect(statuses).toContain(206);
  await phone.screenshot({ path: "test-results/remote-phone-pdf.png" });
  await phone.getByRole("button", { name: "Back" }).click();
  writeFileSync(board, saved);
  await phone.getByRole("button", { name: /^(대화|Chats)$/ }).click();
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

  // An answer glows in the list until its chat is opened on the phone.
  const made = await page.locator(".board-card-claude").last().getAttribute("data-card-id");
  const status = (next: "running" | "done") =>
    page.evaluate(([cardId, s]) => window.cursorTerm.updateClaudeSession({ cardId, status: s }), [made!, next] as const);
  const row = phone.locator(".list .row", { hasText: "proj" }).filter({ hasNotText: "원격 카드" });
  await phone.getByRole("button", { name: "Back" }).click();
  await status("running");
  await expect(row.locator("em.running")).toBeVisible();
  await expect(row).not.toHaveClass(/unseen/);
  await status("done");
  await expect(row).toHaveClass(/unseen done/);
  await phone.reload();
  await expect(row).toHaveClass(/unseen done/);
  await phone.screenshot({ path: "test-results/remote-phone-unseen.png" });
  await row.click();
  await expect(phone.locator(".composer textarea")).toBeVisible();
  await phone.getByRole("button", { name: "Back" }).click();
  await expect(row).toBeVisible();
  await expect(row).not.toHaveClass(/unseen/);

  // Sliding the row left shows the close button; a tap on the row puts it back.
  const slide = async () => {
    // Null when the list is rebuilt just then.
    let at = await row.boundingBox();
    await expect.poll(async () => (at = await row.boundingBox())).not.toBeNull();
    if (!at) return;
    const y = at.y + at.height / 2;
    await phone.mouse.move(at.x + 250, y);
    await phone.mouse.down();
    await phone.mouse.move(at.x + 200, y, { steps: 4 });
    await phone.mouse.move(at.x + 130, y, { steps: 4 });
    await phone.mouse.up();
  };
  const opened = phone.locator(".swipe.open");
  await slide();
  await expect(opened).toHaveCount(1);
  await expect(phone.locator(".composer")).toHaveCount(0);
  await row.click({ position: { x: 150, y: 20 } });
  await expect(opened).toHaveCount(0);
  await expect(phone.locator(".composer")).toHaveCount(0);
  await slide();
  // A change on the Mac rebuilds the list under an open row.
  await status("running");
  await expect(row.locator("em.running")).toBeVisible();
  await expect(opened).toHaveCount(1);
  await phone.waitForTimeout(250);
  await phone.screenshot({ path: "test-results/remote-phone-swipe.png" });
  // So does one that arrives between the press and the release, which must not lose the tap.
  const button = (await opened.locator(".swipe-action").boundingBox())!;
  await phone.mouse.move(button.x + button.width / 2, button.y + button.height / 2);
  await phone.mouse.down();
  await status("done");
  await phone.waitForTimeout(800);
  await phone.mouse.up();
  await expect(phone.locator(".panel.ask")).toBeVisible();
  await phone.locator(".panel.ask button:not(.danger)").click();
  // The change that waited for the finger is shown after it.
  await expect(row.locator("em.done")).toBeVisible();
  await status("running");
  await expect(row.locator("em.running")).toBeVisible();
  await slide();
  await expect(opened).toHaveCount(1);
  await opened.locator(".swipe-action").click();
  await expect(phone.locator(".panel.ask p").first()).toHaveText(/작업 중|working/);
  await phone.screenshot({ path: "test-results/remote-phone-close.png" });
  await phone.locator(".panel.ask .danger").click();
  await expect(page.locator(".board-card-claude")).toHaveCount(cards);
  await expect(row).toHaveCount(0);
  await expect(phone.locator(".sheet-back")).toHaveCount(0);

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
