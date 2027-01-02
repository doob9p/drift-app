import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { agentName, agentRgb, flowSourceId } from "../src/renderer/agent-label";
import { getLocale, setLocale, t, type AppLocale } from "../src/renderer/i18n";

const css = readFileSync(new URL("../src/renderer/styles.css", import.meta.url), "utf8");
const initial = getLocale();

describe("agent label", () => {
  afterEach(() => setLocale(initial));

  it("names the agent, Claude when there is none", () => {
    expect([agentName(undefined), agentName("codex"), agentName("gemini")]).toEqual([
      "Claude",
      "Codex",
      "Gemini",
    ]);
  });

  it.each(["codex", "gemini"] as const)("flow color of %s matches its CSS accent", (agent) => {
    const hex = new RegExp(`\\[data-ai-agent="${agent}"\\][^{]*\\{\\s*--claude: #([0-9a-f]{6})`).exec(css)?.[1];
    const n = parseInt(hex!, 16);
    expect(agentRgb(agent)).toEqual([n >> 16, (n >> 8) & 255, n & 255]);
  });

  it("reads the source card out of a flow key", () => {
    expect(flowSourceId("a>b")).toBe("a");
    expect(flowSourceId("h:a>b")).toBe("a");
  });

  it.each(["ko", "en"] as AppLocale[])("%s strings say which agent", (locale) => {
    setLocale(locale);
    for (const key of [
      "claude.openFailed",
      "close.confirmClaude",
      "board.sheet.ask",
      "board.pdf.ask",
      "board.pdf.quote",
      "board.pdf.marksEmpty",
      "board.webAi.toggle",
      "board.webAi.mode",
      "board.webAi.stop",
      "board.webAi.confirmTitle",
      "board.webAi.confirmBody",
    ]) {
      const text = t(key, { name: "Codex" });
      expect(text, key).toContain("Codex");
      expect(text, key).not.toContain("Claude");
    }
  });
});
