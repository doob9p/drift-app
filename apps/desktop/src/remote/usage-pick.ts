import type { RemoteUsageWindow } from "../shared/remote-core";

/** One AI's limits, shortest first, and the fullest of them; null when it reports none. */
export function usageFor(windows: RemoteUsageWindow[], agent: string): { windows: RemoteUsageWindow[]; peak: number } | null {
  const own = windows.filter((w) => w.agent === agent).sort((a, b) => a.minutes - b.minutes);
  return own.length ? { windows: own, peak: Math.max(...own.map((w) => w.usedPercent)) } : null;
}
