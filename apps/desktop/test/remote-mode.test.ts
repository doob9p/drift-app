import { describe, expect, it } from "vitest";
import { cycleToMode, type ScreenMode } from "../electron/remote/mode";

/** A CLI whose footer steps through `cycle`, one step per Shift+Tab. */
function cli(cycle: ScreenMode[]) {
  let at = 0;
  let presses = 0;
  return {
    read: async () => cycle[at]!,
    press: () => {
      presses += 1;
      at = (at + 1) % cycle.length;
      return true;
    },
    wait: async () => {},
    presses: () => presses,
  };
}

describe("cycleToMode", () => {
  it("presses until the footer shows the target", async () => {
    const io = cli(["default", "acceptEdits", "plan", "other", "auto"]);
    expect(await cycleToMode("auto", io)).toBe("auto");
    expect(io.presses()).toBe(4);
  });

  it("presses nothing when already there or when the footer can't be read", async () => {
    const there = cli(["plan", "auto"]);
    expect(await cycleToMode("plan", there)).toBe("plan");
    const unreadable = cli([null]);
    expect(await cycleToMode("auto", unreadable)).toBeNull();
    expect(there.presses() + unreadable.presses()).toBe(0);
  });

  it("stops when a key changes nothing", async () => {
    const io = cli(["default"]);
    expect(await cycleToMode("auto", io)).toBe("default");
    expect(io.presses()).toBe(1);
  });

  it("stops when the card may not be typed into", async () => {
    const io = cli(["default", "auto"]);
    expect(await cycleToMode("auto", { ...io, press: () => false })).toBe("default");
  });
});
