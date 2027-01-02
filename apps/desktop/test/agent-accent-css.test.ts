import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  new URL("../src/renderer/styles.css", import.meta.url),
  "utf8",
);

/** Body of the rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const head = `\n${selector} {`;
  const start = css.indexOf(head);
  if (start < 0) throw new Error(`no rule: ${selector}`);
  return css.slice(start + head.length, css.indexOf("}", start));
}

// Codex / Gemini cards re-point --claude; a literal orange ignores that.
describe("agent accent on chat cards", () => {
  it.each([
    ".board-card-claude.is-chat .claude-send-btn",
    ".claude-chrome-chip .mode-icon",
    ".claude-prompt-input:focus",
    ".claude-prompt-btn.is-primary",
    ".claude-prompt-btn.is-primary:hover:not(:disabled)",
    ".board-minimap-card.is-unseen-done",
    ".claude-chat-working::before",
    ".claude-chat-more",
    ".claude-chat-todos > .is-in_progress::before",
    "::highlight(claude-chat-find-now)",
    ".board-card-web .board-card-web-ai.is-active",
    ".board-card-web .board-card-web-ai-mode.is-active",
    ".board-card-web.is-ai-active",
    ".board-card-web .board-web-ai-overlay",
    ".board-card-web .board-web-ai-cursor-label",
    ".board-card-web .board-web-ai-scan",
  ])("%s follows the card's accent", (selector) => {
    const body = rule(selector);
    expect(body).toContain("var(--claude)");
    expect(body).not.toMatch(/#d97757/i);
  });
});
