/** Which answers this phone has not opened yet. Only opening the card's chat marks one as seen. */
import type { RemoteAttention, RemoteCard } from "../shared/remote-core";

const KEY = "drift-seen";

function load(): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return saved && typeof saved === "object" ? (saved as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function unseen(card: RemoteCard): RemoteAttention["kind"] | null {
  return card.attention && load()[card.cardId] !== card.attention.id ? card.attention.kind : null;
}

/** `cards`: those on the board now; what was kept for others is dropped. */
export function markSeen(card: RemoteCard, cards: RemoteCard[]): void {
  if (!unseen(card)) return;
  const old = load();
  const kept = cards.flatMap((c) => (old[c.cardId] === undefined ? [] : [[c.cardId, old[c.cardId]!] as const]));
  localStorage.setItem(KEY, JSON.stringify({ ...Object.fromEntries(kept), [card.cardId]: card.attention!.id }));
}
