import { describe, expect, it } from "vitest";
import { accountCard, accountInstall, usageTone } from "../src/renderer/settings-accounts";

describe("usageTone", () => {
  it("warns at 30% left and turns critical at 10%", () => {
    expect(usageTone(31)).toBe("");
    expect(usageTone(30)).toBe("is-low");
    expect(usageTone(11)).toBe("is-low");
    expect(usageTone(10)).toBe("is-critical");
    expect(usageTone(0)).toBe("is-critical");
  });
});

describe("accountInstall", () => {
  it("installs Claude Code natively, without Node.js, per OS", () => {
    expect(accountInstall("claude", "darwin")).toMatchObject({
      command: "curl -fsSL https://claude.ai/install.sh | bash",
      needsNode: false,
    });
    // Wrapped so it also runs when the terminal card's shell is cmd or Git Bash.
    expect(accountInstall("claude", "win32").command).toBe(
      'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"'
    );
  });

  it("installs Codex from npm on every OS", () => {
    for (const os of ["darwin", "win32", "linux"]) {
      expect(accountInstall("codex", os)).toMatchObject({
        command: "npm install -g @openai/codex",
        needsNode: true,
      });
    }
  });
});

describe("accountCard", () => {
  it("tells how to install a missing CLI, not only that it is missing", () => {
    const html = accountCard("codex", { installed: false }, [], "darwin");
    expect(html).toContain('data-action="install"');
    expect(html).toContain('data-action="docs"');
    expect(html).toContain('data-action="recheck"');
    expect(html).toContain("npm install -g @openai/codex");
    expect(html).toContain("Node.js");
  });

  it("shows the native Claude installer without a Node.js note", () => {
    const html = accountCard("claude", { installed: false }, [], "darwin");
    expect(html).toContain("curl -fsSL https://claude.ai/install.sh | bash");
    expect(html).not.toContain("Node.js");
  });

  it("shows no install guide once the CLI is installed", () => {
    const html = accountCard("codex", { installed: true, loggedIn: false }, [], "darwin");
    expect(html).not.toContain('data-action="install"');
    expect(html).not.toContain('data-action="recheck"');
    expect(html).toContain('data-action="login"');
  });
});
