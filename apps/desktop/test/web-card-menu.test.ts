import type { ContextMenuParams, Input, WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import { isDevToolsKey, toggleDevTools, webCardMenuTemplate } from "../electron/web-card-menu";

const contents = (opened = false) =>
  ({
    navigationHistory: { canGoBack: () => true, canGoForward: () => false, goBack: vi.fn(), goForward: vi.fn() },
    isDevToolsOpened: () => opened,
    openDevTools: vi.fn(),
    closeDevTools: vi.fn(),
    inspectElement: vi.fn(),
    getTitle: () => "Page",
    getURL: () => "https://example.com",
  }) as unknown as WebContents;

const params = (over: Partial<ContextMenuParams> = {}) =>
  ({ x: 3, y: 4, linkURL: "", selectionText: "", isEditable: false, editFlags: {}, ...over }) as ContextMenuParams;

const opts = { ko: true, openInCard: vi.fn(), copyText: vi.fn() };
const labels = (p: ContextMenuParams) => webCardMenuTemplate(contents(), p, opts).map((i) => i.label ?? "-");

describe("web card menu", () => {
  it("shows navigation and inspect on a plain page", () => {
    expect(labels(params())).toEqual(["뒤로", "앞으로", "새로고침", "-", "검사"]);
  });

  it("adds link items, offering a new card only for web links", () => {
    expect(labels(params({ linkURL: "https://a.dev" })).slice(0, 2)).toEqual(["새 카드로 열기", "링크 복사"]);
    expect(labels(params({ linkURL: "mailto:a@b.c" })).slice(0, 2)).toEqual(["링크 복사", "-"]);
  });

  it("inspects the clicked element", () => {
    const wc = contents();
    const items = webCardMenuTemplate(wc, params(), opts);
    (items.at(-1)!.click as () => void)();
    expect(wc.openDevTools).toHaveBeenCalled();
    expect(wc.inspectElement).toHaveBeenCalledWith(3, 4);
  });

  it("toggles developer tools", () => {
    const open = contents(true);
    toggleDevTools(open);
    expect(open.closeDevTools).toHaveBeenCalled();
    expect(open.openDevTools).not.toHaveBeenCalled();
  });

  it("matches the platform shortcut", () => {
    const key = (over: Partial<Input>) =>
      ({ type: "keyDown", code: "KeyI", meta: false, alt: false, control: false, shift: false, ...over }) as Input;
    expect(isDevToolsKey(key({ meta: true, alt: true }), true)).toBe(true);
    expect(isDevToolsKey(key({ control: true, shift: true }), false)).toBe(true);
    expect(isDevToolsKey(key({ meta: true }), true)).toBe(false);
  });
});
