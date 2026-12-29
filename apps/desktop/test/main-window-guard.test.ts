import { describe, expect, it, vi } from "vitest";
import { guardAppWindowNavigation } from "../electron/main-window-guard";

function setup() {
  let navigate: any;
  let open: any;
  const openExternal = vi.fn();
  guardAppWindowNavigation(
    {
      on: ((_name: string, h: any) => (navigate = h)) as any,
      setWindowOpenHandler: (h: any) => (open = h),
      getURL: () => "file:///app/dist/index.html",
    },
    openExternal,
  );
  const go = (url: string) => {
    const preventDefault = vi.fn();
    navigate({ preventDefault }, url);
    return preventDefault.mock.calls.length > 0;
  };
  return { go, open: (url: string) => open({ url }), openExternal };
}

describe("guardAppWindowNavigation", () => {
  it("sends web links to the system browser and keeps the app page", () => {
    const { go, open, openExternal } = setup();
    expect(go("https://a.test/")).toBe(true);
    expect(open("mailto:x@a.test")).toEqual({ action: "deny" });
    expect(openExternal.mock.calls).toEqual([["https://a.test/"], ["mailto:x@a.test"]]);
  });

  it("blocks other files without opening them, and allows reloading itself", () => {
    const { go, openExternal } = setup();
    expect(go("file:///tmp/evil.html")).toBe(true);
    expect(go("file:///app/dist/index.html#top")).toBe(false);
    expect(openExternal).not.toHaveBeenCalled();
  });
});
