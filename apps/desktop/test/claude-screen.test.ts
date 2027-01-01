import { describe, expect, it } from "vitest";
import { claudeDialog, claudeDialogFooter, claudeInputShown, claudeMenu, claudeMenuKey, claudeTrust } from "../src/renderer/claude-screen";

const trust = (no: string, yes: string) =>
  [
    "─".repeat(40),
    " Trust this folder?",
    "",
    " /Users/me",
    "",
    " This is your home folder, so Yes lasts for this session only.",
    " Files here can run code without asking.",
    "",
    ` ${no} No, exit`,
    ` ${yes} Yes, I trust this folder`,
    "",
    " enter to confirm · esc to cancel",
    "",
    "",
  ].join("\n");

describe("claudeTrust", () => {
  it("moves to yes first, then accepts", () => {
    expect(claudeTrust(trust("❯", " "))).toEqual({ folder: "/Users/me", key: "\x1b[B" });
    expect(claudeTrust(trust(" ", "❯"))).toEqual({ folder: "/Users/me", key: "\r" });
  });

  it("ignores other screens", () => {
    expect(claudeTrust("❯ hello")).toBeNull();
    expect(claudeTrust(`${trust("❯", " ")}\n❯ \n  ? for shortcuts\n  auto mode`)).toBeNull();
  });
});

describe("claudeInputShown", () => {
  it("is false under the trust dialog", () => {
    expect(claudeInputShown(trust("❯", " "))).toBe(false);
  });

  it("is true when a reply only quotes the footer", () => {
    expect(claudeInputShown("press enter to confirm\n\n────\n❯ \n────\n  ? for shortcuts")).toBe(true);
  });
});

const switchModel = (yes: string, no: string) =>
  [
    "  Brewed for 57s · done 8:54 PM",
    "─".repeat(60),
    "",
    " Switch model?",
    " Your next response will be slower and use more tokens",
    "",
    " This conversation is cached for the current model. Switching to Sonnet 5.6",
    " means the full history gets re-read.",
    "",
    ` ${yes} 1. Yes, switch to Sonnet 5.6`,
    ` ${no} 2. No, go back`,
    "",
    " enter to confirm · esc to cancel",
    "",
  ].join("\n");

describe("claudeMenu", () => {
  it("reads the switch-model question", () => {
    expect(claudeMenu(switchModel("❯", " "))).toEqual({
      title: "Switch model?",
      body: "Your next response will be slower and use more tokens\nThis conversation is cached for the current model. Switching to Sonnet 5.6 means the full history gets re-read.",
      options: ["Yes, switch to Sonnet 5.6", "No, go back"],
      selected: 0,
    });
    expect(claudeMenu(switchModel(" ", "❯"))?.selected).toBe(1);
  });

  it("steers with arrows, then Enter", () => {
    const menu = claudeMenu(switchModel("❯", " "))!;
    expect(claudeMenuKey(menu, 0)).toBe("\r");
    expect(claudeMenuKey(menu, 1)).toBe("\x1b[B");
    expect(claudeMenuKey({ ...menu, selected: 1 }, 0)).toBe("\x1b[A");
  });

  it("ignores screens without a menu", () => {
    expect(claudeMenu("❯ hello\n  ? for shortcuts")).toBeNull();
    expect(claudeMenu(`${switchModel("❯", " ")}\n❯ \n  ? for shortcuts`)).toBeNull();
    // Nothing selected: it cannot be steered.
    expect(claudeMenu(switchModel(" ", " "))).toBeNull();
  });
});

const mcpServers = [
  "  earlier reply text",
  "─".repeat(60),
  "   New MCP servers found in .mcp.json",
  "",
  "   Select any you wish to enable.",
  "",
  "   ❯ ◉ github",
  "     ◯ linear",
  "",
  "   Space to toggle · Enter to confirm · Esc to reject all",
  "",
].join("\n");

describe("claudeDialog", () => {
  it("takes the rows under the last rule, dedented", () => {
    expect(claudeDialog(mcpServers)).toBe(
      "New MCP servers found in .mcp.json\n\nSelect any you wish to enable.\n\n❯ ◉ github\n  ◯ linear\n\nSpace to toggle · Enter to confirm · Esc to reject all"
    );
  });

  it("falls back to the last rows without a rule", () => {
    const rows = Array.from({ length: 40 }, (_, i) => `row ${i}`).join("\n");
    expect(claudeDialog(rows, 3)).toBe("row 37\nrow 38\nrow 39");
  });

  it("is not a numbered menu", () => {
    expect(claudeMenu(mcpServers)).toBeNull();
  });
});

describe("claudeDialogFooter", () => {
  it("knows the key hints of other dialogs", () => {
    expect(claudeDialogFooter(mcpServers)).toBe(true);
    expect(claudeDialogFooter("Resume a session\n❯ fix the build\n\n↑↓ to navigate · esc to go back")).toBe(true);
    expect(claudeInputShown("❯ fix the build\n\nesc to go back")).toBe(false);
  });

  it("is false under the input box", () => {
    expect(claudeDialogFooter("────\n❯ \n────\n  ? for shortcuts")).toBe(false);
  });
});
