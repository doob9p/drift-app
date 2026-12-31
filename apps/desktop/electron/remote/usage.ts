/** Plan limits for the phone, and a note when a used-up one comes back. */
import type { RemoteUsageWindow } from "../../src/shared/remote-core";
import type { CodexUsage } from "../codex-usage";

/** Near enough to the limit that someone is waiting for it to reset. */
const NEAR_LIMIT = 90;
const WEEK_MINUTES = 7 * 24 * 60;

type ClaudeWindow = { usedPercent: number; resetsAt?: number };

export function usageWindows(
  claude: { fiveHour?: ClaudeWindow; sevenDay?: ClaudeWindow } | null,
  codex: CodexUsage | null,
  now = Date.now()
): RemoteUsageWindow[] {
  const all: RemoteUsageWindow[] = [];
  const add = (agent: RemoteUsageWindow["agent"], minutes: number, w?: ClaudeWindow) => {
    // A window that has reset since it was read says nothing any more.
    if (w && !(w.resetsAt && w.resetsAt * 1000 <= now)) {
      all.push({ agent, minutes, usedPercent: Math.round(w.usedPercent), ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}) });
    }
  };
  add("claude", 5 * 60, claude?.fiveHour);
  add("claude", WEEK_MINUTES, claude?.sevenDay);
  for (const w of codex?.windows ?? []) add("codex", w.windowMinutes, w);
  return all;
}

/** Feed the current windows; returns the agents whose nearly full limit has just reset. */
export function createResetWatch() {
  const waiting = new Map<string, { agent: RemoteUsageWindow["agent"]; resetsAt: number }>();
  return (windows: RemoteUsageWindow[], now = Date.now()): RemoteUsageWindow["agent"][] => {
    for (const w of windows) {
      const key = `${w.agent}:${w.minutes}`;
      if (w.usedPercent >= NEAR_LIMIT && w.resetsAt) waiting.set(key, { agent: w.agent, resetsAt: w.resetsAt });
    }
    const done: RemoteUsageWindow["agent"][] = [];
    for (const [key, w] of waiting) {
      if (w.resetsAt * 1000 > now) continue;
      waiting.delete(key);
      done.push(w.agent);
    }
    return [...new Set(done)];
  };
}
