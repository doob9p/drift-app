import { describe, expect, it, vi } from "vitest";
import { guardWebCardPermissions } from "../electron/web-card-permissions";

function setup(answer: boolean) {
  let request: any;
  let check: any;
  const ask = vi.fn(async () => answer);
  guardWebCardPermissions(
    {
      setPermissionRequestHandler: (h: any) => (request = h),
      setPermissionCheckHandler: (h: any) => (check = h),
    },
    ask,
  );
  const req = (permission: string, mediaTypes?: string[], url = "https://a.test/x") =>
    new Promise<boolean>((done) => request(null, permission, done, { requestingUrl: url, mediaTypes }));
  const chk = (permission: string, mediaType?: string, origin = "https://a.test/") =>
    check(null, permission, origin, { mediaType });
  return { ask, req, chk };
}

describe("guardWebCardPermissions", () => {
  it("asks before camera and microphone, then remembers the answer per origin", async () => {
    const { ask, req, chk } = setup(true);
    expect(chk("media", "video")).toBe(false);
    expect(await req("media", ["video", "audio"])).toBe(true);
    expect(await req("media", ["audio"])).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith("https://a.test", ["camera", "microphone"]);
    expect(chk("media", "video")).toBe(true);
    expect(chk("media", "video", "https://b.test/")).toBe(false);
  });

  it("keeps a denial and asks once for simultaneous requests", async () => {
    const { ask, req } = setup(false);
    expect(await Promise.all([req("geolocation"), req("geolocation")])).toEqual([false, false]);
    expect(await req("geolocation")).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("allows harmless features and denies unknown ones without asking", async () => {
    const { ask, req } = setup(true);
    expect(await req("fullscreen")).toBe(true);
    expect(await req("serial")).toBe(false);
    expect(await req("media", [])).toBe(false);
    expect(await req("geolocation", undefined, "about:blank")).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });
});
