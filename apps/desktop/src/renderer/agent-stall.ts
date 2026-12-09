/**
 * Spotting a team room whose coordinator Claude card stopped (closed card, or the
 * drift MCP tools never connected). The coordinator posts a plan right after it
 * starts and reacts to every result or owner message, so a room that waits on it
 * for too long has nobody driving it.
 */

/** No coordinator message at all this long after the task was handed over. */
export const START_STALL_MS = 3 * 60_000;
/** The coordinator hasn't reacted to the latest result/message for this long. */
export const IDLE_STALL_MS = 10 * 60_000;

type Msg = { author: string; createdAt: number };
type Job = { status: string };

export type LeadStall = { kind: "start" | "idle"; at: number };

/**
 * When the room counts as stalled (it may be in the future), or null when the
 * coordinator spoke last or agents are still working on its requests.
 */
export function leadStall(messages: Msg[], jobs: Job[]): LeadStall | null {
  const last = messages.at(-1);
  if (!last || last.author === "lead") return null;
  if (!messages.some((m) => m.author === "lead")) return { kind: "start", at: last.createdAt + START_STALL_MS };
  // Agents still on it: the coordinator is rightly waiting.
  if (jobs.some((j) => j.status === "pending" || j.status === "working")) return null;
  return { kind: "idle", at: last.createdAt + IDLE_STALL_MS };
}
