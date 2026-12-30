import { describe, expect, it } from "vitest";
import { isSystemShortcut } from "../electron/system-keys";

describe("isSystemShortcut", () => {
  it("refuses macOS shortcuts that leave the allowed app", () => {
    const blocked: Array<[string, string[]]> = [
      ["space", ["cmd"]], ["Space", ["option"]], ["tab", ["command"]], ["up", ["ctrl"]],
      ["f2", ["control"]], ["escape", ["cmd", "alt"]], ["q", ["cmd", "ctrl"]],
    ];
    for (const [k, m] of blocked) expect(isSystemShortcut(k, m, "darwin"), `${m}+${k}`).toBe(true);
  });

  it("keeps ordinary editing keys", () => {
    const allowed: Array<[string, string[]]> = [
      ["space", []], ["tab", ["shift"]], ["left", ["cmd"]], ["s", ["cmd"]], ["q", ["cmd"]], ["right", ["alt"]],
    ];
    for (const [k, m] of allowed) expect(isSystemShortcut(k, m, "darwin"), `${m}+${k}`).toBe(false);
  });

  it("refuses Windows-key and app-switcher combos on Windows", () => {
    expect(isSystemShortcut("r", ["meta"], "win32")).toBe(true);
    expect(isSystemShortcut("tab", ["alt"], "win32")).toBe(true);
    expect(isSystemShortcut("left", ["ctrl"], "win32")).toBe(false);
  });
});
