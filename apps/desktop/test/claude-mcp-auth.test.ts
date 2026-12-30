import { describe, expect, it } from "vitest";
import { mcpAuthError } from "../electron/claude-mcp";

describe("mcpAuthError", () => {
  it("returns the last line without terminal sequences", () => {
    expect(mcpAuthError("Starting\r\n\x1b[31mCouldn't complete authentication\x1b[0m\r\n\x1b[?25h")).toBe(
      "Couldn't complete authentication"
    );
  });

  it("keeps the sign-in URL out of the message", () => {
    const out = "\x1b]8;;https://example.com/auth?state=abc\x07open\x1b]8;;\x07\r\nFailed at https://example.com/auth?code=1\r\n";
    expect(mcpAuthError(out)).toBe("Failed at");
  });
});
