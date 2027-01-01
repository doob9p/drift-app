import { describe, expect, it } from "vitest";
import { TAILSCALE_BINS, tailscaleBin, tailscaleStateFrom } from "../electron/remote/tailscale";
import { remoteSetupSteps } from "../src/shared/remote-core";

describe("tailscale state", () => {
  it("finds the first installed CLI, or none", () => {
    expect(tailscaleBin(() => false)).toBeNull();
    const app = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
    expect(TAILSCALE_BINS).toContain(app);
    expect(tailscaleBin((p) => p === app)).toBe(app);
  });

  it("tells a missing install apart from signed out and switched off", () => {
    // Before: all three were the one "no_tailscale" error, which only said "install it".
    expect(tailscaleStateFrom({ bin: null, backend: null, address: null })).toBe("missing");
    expect(tailscaleStateFrom({ bin: "/x/tailscale", backend: "NeedsLogin", address: null })).toBe("signed_out");
    expect(tailscaleStateFrom({ bin: "/x/tailscale", backend: "NeedsMachineAuth", address: null })).toBe("signed_out");
    expect(tailscaleStateFrom({ bin: "/x/tailscale", backend: "Stopped", address: null })).toBe("stopped");
    // The app is installed but not open: its service does not answer.
    expect(tailscaleStateFrom({ bin: "/x/tailscale", backend: null, address: null })).toBe("stopped");
    expect(tailscaleStateFrom({ bin: "/x/tailscale", backend: "Running", address: "100.64.0.2" })).toBe("running");
  });

  it("trusts a Tailscale address over the CLI", () => {
    expect(tailscaleStateFrom({ bin: null, backend: null, address: "100.64.0.2" })).toBe("running");
  });
});

describe("remote setup steps", () => {
  const states = (s: Parameters<typeof remoteSetupSteps>[0]) => remoteSetupSteps(s).map((x) => `${x.id}:${x.state}`);

  it("starts at installing when Tailscale is missing", () => {
    expect(states("missing")).toEqual(["install:current", "signin:todo", "phone:todo"]);
  });

  it("moves to signing in, then to the phone", () => {
    expect(states("signed_out")).toEqual(["install:done", "signin:current", "phone:todo"]);
    expect(states("stopped")).toEqual(["install:done", "signin:current", "phone:todo"]);
    expect(states("running")).toEqual(["install:done", "signin:done", "phone:current"]);
  });
});
