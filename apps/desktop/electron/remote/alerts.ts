/** Which changes of the agent cards are worth a buzz on the phone. */
export type AlertKind = "waiting" | "done" | "error";

export function createAlertTracker() {
  const seen = new Map<string, string>();
  /** Feed the current cards; returns what newly happened. A card seen for the first time is silent. */
  return (cards: { cardId: string; status: string; asking: boolean }[]): { cardId: string; kind: AlertKind }[] => {
    const out: { cardId: string; kind: AlertKind }[] = [];
    const open = new Set<string>();
    for (const c of cards) {
      open.add(c.cardId);
      const next = c.asking || c.status === "waiting" ? "waiting" : c.status;
      const prev = seen.get(c.cardId);
      seen.set(c.cardId, next);
      if (prev === undefined || prev === next) continue;
      if (next === "waiting") out.push({ cardId: c.cardId, kind: next });
      // "Finished" only for a turn that was actually going.
      else if ((next === "done" || next === "error") && (prev === "running" || prev === "waiting")) {
        out.push({ cardId: c.cardId, kind: next });
      }
    }
    for (const id of seen.keys()) if (!open.has(id)) seen.delete(id);
    return out;
  };
}
