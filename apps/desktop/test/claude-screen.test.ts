import { describe, expect, it } from "vitest";
import { claudeInputShown, claudeTrust } from "../src/renderer/claude-screen";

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
