/**
 * "Race": the same task given to several agents (Claude, Codex, Gemini), each
 * in its own git worktree from the same commit; the user adopts the result
 * they like into the original folder. Pure helpers, no DOM / no Node.
 */

export type RaceAgent = "claude" | "codex" | "gemini";

export const RACE_AGENTS: readonly RaceAgent[] = ["claude", "codex", "gemini"];

export const RACE_AGENT_LABEL: Record<RaceAgent, string> = {
  claude: "Claude",
  codex: "Codex",
  gemini: "Gemini",
};

/** What a race card remembers (persisted with the card). */
export type RaceInfo = {
  id: string;
  agent: RaceAgent;
  /** Commit every worktree started from; adopt diffs against it. */
  base: string;
  /** Folder the result is adopted into (the source card's cwd). */
  target: string;
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Race id, e.g. 1224-091530-ab12 (also the branch suffix). */
export function raceId(now: number, rand: string): string {
  const d = new Date(now);
  const safe = rand.replace(/[^a-z0-9]/gi, "").slice(0, 6) || "x";
  return `${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${safe}`;
}

/** Worktree branch for one racer, e.g. drift/race/1224-091530-ab12-codex */
export function raceBranch(id: string, agent: RaceAgent): string {
  return `drift/race/${id}-${agent}`;
}

/** Kickoff prompt (one line: CLIs take it as a single argument). */
export function buildRacePrompt(task: string): string {
  const oneLine = task.replace(/\s*[\r\n]+\s*/g, " ").trim();
  return (
    `${oneLine} ` +
    "(This folder is a separate git worktree made for this task; other agents are solving the same task in their own worktrees. " +
    "Leave your changes uncommitted so they can be compared and adopted.)"
  );
}

/** Card positions: one row under the source card, left to right. */
export function raceLayout(
  source: { x: number; y: number; h: number },
  count: number,
  card: { w: number; gap: number }
): Array<{ x: number; y: number }> {
  return Array.from({ length: count }, (_, i) => ({
    x: Math.round(source.x + i * (card.w + card.gap)),
    y: Math.round(source.y + source.h + card.gap * 2),
  }));
}
