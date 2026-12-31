/** Which changes of the agent cards are worth a buzz on the phone: only what happens away from the Mac. */
export type AlertKind = "waiting" | "done" | "error";

/** A turn shorter than this is not worth saying it finished. */
const LONG_TURN_MS = 3 * 60_000;

export function createAlertTracker() {
  const seen = new Map<string, string>();
  const startedAt = new Map<string, number>();
  /** Waits that came up while someone was at the Mac, said once they leave. */
  const held = new Set<string>();
  /** Feed the current cards; returns what is worth sending now. A card seen for the first time is silent. */
  return (
    cards: { cardId: string; status: string; asking: boolean }[],
    { away, now }: { away: boolean; now: number }
  ): { cardId: string; kind: AlertKind }[] => {
    const out: { cardId: string; kind: AlertKind }[] = [];
    const open = new Set<string>();
    for (const c of cards) {
      open.add(c.cardId);
      const next = c.asking || c.status === "waiting" ? "waiting" : c.status;
      const prev = seen.get(c.cardId);
      seen.set(c.cardId, next);
      const going = prev === "running" || prev === "waiting";
      if (next === "running" && !going) startedAt.set(c.cardId, now);
      if (next !== "waiting") held.delete(c.cardId);
      else if (prev !== undefined && prev !== next) held.add(c.cardId);
      if (away && held.delete(c.cardId)) out.push({ cardId: c.cardId, kind: "waiting" });
      // "Finished" only for a turn that was actually going.
      if (!away || !going || prev === next) continue;
      const long = now - (startedAt.get(c.cardId) ?? now) >= LONG_TURN_MS;
      if (next === "error" || (next === "done" && long)) out.push({ cardId: c.cardId, kind: next });
    }
    for (const id of seen.keys()) {
      if (open.has(id)) continue;
      seen.delete(id);
      startedAt.delete(id);
      held.delete(id);
    }
    return out;
  };
}
