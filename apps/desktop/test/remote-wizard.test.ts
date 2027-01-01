import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRemotePush } from "../electron/remote/push";
import { holdsPairing, type RemoteStatus } from "../src/shared/remote-core";
import { canContinue, pairedSince, wizardSteps } from "../src/shared/remote-wizard-core";

const status = (over: Partial<RemoteStatus> = {}): RemoteStatus => ({
  enabled: true,
  tailscale: "running",
  url: "http://100.64.0.2:47615",
  push: false,
  error: null,
  devices: [],
  ...over,
});

describe("connect-a-phone steps", () => {
  it("skips the certificate and phone steps without notifications", () => {
    expect(wizardSteps(false)).toEqual(["type", "tailscale", "qr", "done"]);
    expect(wizardSteps(true)).toEqual(["type", "tailscale", "https", "qr", "phone", "done"]);
  });

  it("holds each step until what it asks for is there", () => {
    const at = (s: RemoteStatus, more = {}) => ({ status: s, alerts: true, phone: "Android" as const, paired: false, ...more });
    expect(canContinue("tailscale", at(status({ url: null })))).toBe(false);
    expect(canContinue("https", at(status()))).toBe(false);
    expect(canContinue("https", at(status({ url: "https://mac.tail1.ts.net:47615" })))).toBe(true);
    expect(canContinue("qr", at(status()))).toBe(false);
    expect(canContinue("qr", at(status(), { paired: true }))).toBe(true);
    // An iPhone pairs from the Home Screen, one step later.
    expect(canContinue("qr", at(status(), { phone: "iPhone" }))).toBe(true);
    expect(canContinue("qr", at(status(), { phone: "iPhone", alerts: false }))).toBe(false);
    expect(canContinue("phone", at(status()))).toBe(false);
  });

  it("tells a new device from the ones already there", () => {
    const device = { id: "a", name: "iPhone", createdAt: 0, lastSeen: 0, connected: false, notify: "none" as const };
    expect(pairedSince(new Set(["a"]), status({ devices: [device] }))).toBeNull();
    expect(pairedSince(new Set(), status({ devices: [device] }))?.id).toBe("a");
  });

  it("leaves the code unused only in iPhone Safari over https", () => {
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari";
    expect(holdsPairing(iphone, false, "https:")).toBe(true);
    expect(holdsPairing(iphone, true, "https:")).toBe(false);
    expect(holdsPairing(iphone, false, "http:")).toBe(false);
    expect(holdsPairing("Mozilla/5.0 (Linux; Android 15) Chrome", false, "https:")).toBe(false);
  });
});

describe("notifications per device", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "drift-push-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const sub = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "p", auth: "a" } };
  const message = { title: "t", body: "b", cardId: "c" };

  it("stays off after the phone subscribes again, until switched back on", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const file = () => path.join(dir, "push.json");
    const push = createRemotePush({ file, send });
    expect(push.state("d1")).toBe("none");
    push.subscribe("d1", sub);
    push.setMuted("d1", true);
    push.subscribe("d1", sub);
    await push.notify(message, "https://x.ts.net", new Set());
    expect(send).not.toHaveBeenCalled();
    // Survives a restart.
    expect(createRemotePush({ file, send }).state("d1")).toBe("muted");
    push.setMuted("d1", false);
    await push.notify(message, "https://x.ts.net", new Set());
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("forgets the switch with the device", () => {
    const push = createRemotePush({ file: () => path.join(dir, "push.json"), send: vi.fn() });
    push.subscribe("d1", sub);
    push.setMuted("d1", true);
    push.forget("d1");
    push.subscribe("d1", sub);
    expect(push.state("d1")).toBe("on");
  });
});
