import { describe, expect, it } from "vitest";
import { detectClaudePermissionMode } from "../src/renderer/claude-mode-screen";

/** Bottom of a Claude Code screen; footer text captured from CLI 2.1.333. */
const screen = (footer: string, body = "● Done.") =>
  [body, "", "────────────", "❯ ", "────────────", `  ${footer}`, ""].join("\n");

describe("detectClaudePermissionMode", () => {
  it("reads each Shift+Tab mode from the footer", () => {
    expect(detectClaudePermissionMode(screen("⏵⏵ auto mode on (shift+tab to cycle)"))).toBe("auto");
    expect(detectClaudePermissionMode(screen("⏸ manual mode on · ? for shortcuts"))).toBe("default");
    expect(detectClaudePermissionMode(screen("⏵⏵ accept edits on (shift+tab to cycle)"))).toBe("acceptEdits");
    expect(detectClaudePermissionMode(screen("⏸ plan mode on (shift+tab to cycle)"))).toBe("plan");
    expect(detectClaudePermissionMode(screen("⏵⏵ bypass permissions on (shift+tab to cycle)"))).toBe("other");
  });

  it("ignores mode words higher up in the conversation", () => {
    const text = [
      "● I switched to plan mode on purpose earlier.",
      "",
      "",
      "",
      "",
      "",
      "",
      "❯ ",
      "  ? for shortcuts",
    ].join("\n");
    expect(detectClaudePermissionMode(text)).toBeNull();
  });

  it("returns null for an empty or unrelated screen", () => {
    expect(detectClaudePermissionMode("")).toBeNull();
    expect(detectClaudePermissionMode("$ ls\nREADME.md\n")).toBeNull();
  });
});
