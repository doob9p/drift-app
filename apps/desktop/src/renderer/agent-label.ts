/** Which AI a card or link belongs to: its display name and flow color. */
import type { CliAgent } from "./board-types";

export function agentName(agent?: CliAgent): string {
  return agent === "codex" ? "Codex" : agent === "gemini" ? "Gemini" : "Claude";
}

/** Same colors as the --claude overrides in styles.css; null keeps the theme's. */
export function agentRgb(agent?: CliAgent): [number, number, number] | null {
  return agent === "codex" ? [34, 184, 207] : agent === "gemini" ? [163, 113, 247] : null;
}

/** Flow keys are "source>target", with an "h:" prefix for one-off handoffs. */
export function flowSourceId(key: string): string {
  return key.replace(/^h:/, "").split(">")[0];
}
