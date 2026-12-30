import { request } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const shown = vi.hoisted(() => [] as string[]);
vi.mock("electron", () => ({
  dialog: {
    showMessageBox: async (o: { message: string }) => {
      shown.push(o.message);
      return { response: 0 };
    },
  },
  nativeImage: {},
  webContents: { fromId: () => guest },
}));

import { isBlockedApp } from "../electron/app-blocklist";
import { createAppControlPolicy } from "../electron/app-control-policy";
import { buildActionArgs, collectSensitiveRefsFromMatches } from "../electron/agent-desktop";
import { createClaudeHost } from "../electron/claude-host";
import { bracketedPaste, isAwaitingApproval, sanitizePaste } from "../electron/inbox/paste";
import { createWebAi } from "../electron/web-ai";

let guest: unknown;

describe("pasted text", () => {
  it("cannot leave the bracketed paste", () => {
    expect(sanitizePaste("a\x1b[201~\rrm\x03\x9b\tb\r\nc")).toBe("a[201~\nrm\tb\nc");
    const p = bracketedPaste("x\x1b[201~\ny");
    expect(p).toBe("\x1b[200~x[201~\ry\x1b[201~");
  });

  it("treats a waiting card as awaiting approval", () => {
    expect(isAwaitingApproval({ cardId: "a", status: "waiting" })).toBe(true);
    expect(isAwaitingApproval({ cardId: "a", status: "done" })).toBe(false);
  });
});

describe("blocked apps", () => {
  it("blocks Korean names and bundle ids", () => {
    for (const name of ["터미널", "키체인 접근", "시스템 설정", "암호", "활성 상태 보기", "com.apple.Passwords"]) {
      expect(isBlockedApp(name), name).toBe(true);
    }
    for (const name of ["메모", "Notes", "Xcode", "com.apple.Notes"]) {
      expect(isBlockedApp(name), name).toBe(false);
    }
  });

  it("asks again when the same request lands on another app", async () => {
    const policy = createAppControlPolicy();
    await policy.ensureAllowed("Code", "Code");
    await policy.ensureAllowed("Code", "Code");
    expect(shown).toHaveLength(1);
    await policy.ensureAllowed("Code", "Xcode");
    expect(shown).toHaveLength(2);
    expect(shown[1]).toContain("Xcode");
  });
});

describe("desktop press", () => {
  const press = (combo: string) => buildActionArgs({ action: "press", combo, app: "Notes" }).ok;

  it("does not enter text", () => {
    for (const c of ["a", "shift+a", "option+2", "1", "-", "+", "shift+minus"]) expect(press(c), c).toBe(false);
    // Outside macOS a cmd combo is the Windows key, which belongs to the shell.
    const mod = process.platform === "darwin" ? "cmd" : "ctrl";
    for (const c of ["return", "tab", "escape", "space", `${mod}+s`, "ctrl+a", `${mod}+-`, "shift+tab", "f5"]) {
      expect(press(c), c).toBe(true);
    }
  });

  it("marks password-labelled fields from find results", () => {
    const refs = collectSensitiveRefsFromMatches({ matches: [{ role: "textfield", name: "비밀번호", ref_id: "@s:e1" }] });
    expect([...refs]).toEqual(["@s:e1"]);
  });
});

describe("hook server", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drift-hook-test-"));
  const host = createClaudeHost({
    hooksDir: () => dir,
    userDataDir: () => dir,
    onHook: () => {},
    onUsage: () => {},
    onPromptOpen: () => {},
    onPromptClose: () => {},
    writeToTab: () => true,
    listOtherSessions: () => [],
  });
  afterAll(() => {
    host.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  async function get(route: string, headers: Record<string, string> = {}): Promise<number> {
    const port = await host.startServer();
    return new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: route, headers }, (res) => {
        res.resume();
        resolve(res.statusCode!);
      });
      req.on("error", reject);
      req.end();
    });
  }

  it("accepts only the key it handed out, from a local non-browser client", async () => {
    const ok = `/mcp/${host.routeKey("card-1")}/sessions`;
    expect(await get(ok)).toBe(200);
    expect(await get(ok, { Origin: "https://evil.example" })).toBe(403);
    expect(await get(ok, { Host: "evil.example" })).toBe(403);
    expect(await get("/mcp/card-1/sessions")).toBe(403);
    expect(await get(`/mcp/${host.routeKey("card-1").replace("card-1", "card-2")}/sessions`)).toBe(403);
    expect(await get("/mcp/%E0%A4%A/sessions")).toBe(403);
  });
});

describe("web card confirmation", () => {
  const sent: string[] = [];
  const asked: string[] = [];
  const top = { framesInSubtree: [] as unknown[] };
  top.framesInSubtree = [top];
  let answers: Array<[string, unknown]> = [];
  guest = {
    id: 1,
    mainFrame: top,
    isDestroyed: () => false,
    isLoading: () => false,
    getZoomFactor: () => 1,
    sendInputEvent: (e: { type: string }) => sent.push(e.type),
    executeJavaScript: async (js: string) => answers.find(([mark]) => js.includes(mark))?.[1] ?? null,
  };
  const web = createWebAi({
    ask: async (type, payload) => {
      if (type === "list") return [{ cardId: "w", title: "t", url: "u", webContentsId: 1, aiAllowed: true }];
      asked.push((payload as { label: string }).label);
      return { ok: false };
    },
    tell: () => {},
  });

  it("asks before a coordinate click or Enter on a risky button", async () => {
    answers = [["elementFromPoint", { frame: false, label: "결제하기" }]];
    expect((await web.handleTool("c", "web_click", { x: 1, y: 1 })).error).toContain("결제하기");
    answers = [["a.form", ["Delete account"]]];
    expect((await web.handleTool("c", "web_key", { key: "enter" })).error).toContain("Delete account");
    expect(asked).toEqual(["결제하기", "Delete account"]);
    expect(sent).toEqual([]);
  });

  it("refuses to type into a password field inside an iframe", async () => {
    const child = { executeJavaScript: async () => ({ password: true }) };
    top.framesInSubtree = [top, child];
    answers = [["frame: !!a", { password: false, frame: true }]];
    expect((await web.handleTool("c", "web_type", { text: "x" })).error).toContain("password");
  });
});
