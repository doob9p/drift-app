import { beforeEach, describe, expect, it, vi } from "vitest";

const sent: Array<{ type: string; keyCode: string }> = [];
let passwordFocused = false;

vi.mock("electron", () => ({
  webContents: {
    fromId: () => guest,
  },
}));

import { createWebAi } from "../electron/web-ai";

const top = { framesInSubtree: [] as unknown[] };
top.framesInSubtree = [top];
const guest = {
  id: 1,
  mainFrame: top,
  isDestroyed: () => false,
  isLoading: () => false,
  getZoomFactor: () => 1,
  sendInputEvent: (e: { type: string; keyCode: string }) => sent.push(e),
  executeJavaScript: async (js: string) =>
    js.includes("frame: !!a") ? { password: passwordFocused, frame: false } : null,
};

const web = createWebAi({
  ask: async (type) =>
    type === "list" ? [{ cardId: "w", title: "t", url: "u", webContentsId: 1, aiAllowed: true }] : null,
  tell: () => {},
});
const key = (args: Record<string, unknown>) => web.handleTool("c", "web_key", args);
const events = () => sent.map((e) => `${e.type}:${e.keyCode}`);

beforeEach(() => {
  sent.length = 0;
  passwordFocused = false;
});

describe("web_key", () => {
  it("presses letters and digits without entering text", async () => {
    expect((await key({ key: "w" })).error).toBeUndefined();
    expect((await key({ key: "7" })).error).toBeUndefined();
    expect(events()).toEqual(["keyDown:W", "keyUp:W", "keyDown:7", "keyUp:7"]);
  });

  it("holds a key for holdMs before releasing it", async () => {
    const started = Date.now();
    let releasedAt = 0;
    const push = vi.spyOn(guest, "sendInputEvent").mockImplementation((e) => {
      if (e.type === "keyUp") releasedAt = Date.now();
      return sent.push(e);
    });
    const r = await key({ key: "right", holdMs: 600 });
    push.mockRestore();
    expect(r.text).toContain("600");
    expect(events()).toEqual(["keyDown:Right", "keyUp:Right"]);
    // 200 ms cursor delay before the press.
    expect(releasedAt - started).toBeGreaterThanOrEqual(790);
  });

  it("refuses characters while a password field has focus", async () => {
    passwordFocused = true;
    for (const k of ["a", "1", "space"]) expect((await key({ key: k })).error, k).toContain("password");
    expect(sent).toEqual([]);
  });

  it("rejects symbols and bad hold times", async () => {
    expect((await key({ key: "#" })).error).toContain("Unsupported");
    expect((await key({ key: "ab" })).error).toContain("Unsupported");
    expect((await key({ key: "constructor" })).error).toContain("Unsupported");
    expect((await key({ key: "a", holdMs: 60_000 })).error).toContain("holdMs");
    expect((await key({ key: "a", holdMs: -1 })).error).toContain("holdMs");
    expect(sent).toEqual([]);
  });
});
