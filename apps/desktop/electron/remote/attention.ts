import type { RemoteAttention } from "../../src/shared/remote-core";

/**
 * What each agent card last did that its user has to see. Every event gets its
 * own number: a phone keeps the one it has opened, so a later one shows again.
 * Looking at the card on the Mac does not take it back.
 */
export function createAttentionTracker() {
  const seen = new Map<string, string>();
  const current = new Map<string, RemoteAttention>();
  let last = 0;
  return {
    /** A card seen for the first time is silent: its state is from before. */
    feed(cards: { cardId: string; status: string; asking: boolean }[], now: number): void {
      const open = new Set<string>();
      for (const c of cards) {
        open.add(c.cardId);
        const next = c.asking ? "waiting" : c.status;
        const prev = seen.get(c.cardId);
        seen.set(c.cardId, next);
        if (prev === undefined || prev === next) continue;
        if (next === "done" || next === "error" || next === "waiting") {
          // Ahead of every earlier number, those of the last run included.
          last = Math.max(now, last + 1);
          current.set(c.cardId, { kind: next, id: last });
        } else if (next === "running" || prev === "waiting") {
          current.delete(c.cardId);
        }
      }
      for (const id of seen.keys()) {
        if (open.has(id)) continue;
        seen.delete(id);
        current.delete(id);
      }
    },
    of: (cardId: string): RemoteAttention | undefined => current.get(cardId),
  };
}
