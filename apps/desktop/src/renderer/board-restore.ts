import type { BoardPersistedState } from "./board-types.js";

type SavedCard = BoardPersistedState["cards"][number];

/**
 * Terminal / agent cards are reopened one by one at launch. Until that ends
 * the board is incomplete (no saves), and a card that could not reopen must
 * stay in the file so the next launch can try again.
 */
export function createRestoreLedger() {
  const pending = new Map<string, SavedCard>();
  let done = false;
  return {
    /** The saved cards are on the board (set once, before agent cards reopen). */
    applied: false,
    begin(saved: BoardPersistedState, sshSessionIds: Set<string>): void {
      for (const card of saved.cards) {
        if (card.kind === "terminal") {
          // A deleted SSH session can never reopen.
          const ssh = card.sshSessionId?.trim();
          if (!ssh || sshSessionIds.has(ssh)) pending.set(card.id, card);
        } else if (card.kind === "claude" && card.cwd?.trim()) {
          pending.set(card.id, card);
        }
      }
    },
    restored(cardId: string): void {
      pending.delete(cardId);
    },
    finish(): void {
      done = true;
    },
    /** Saved cards that did not reopen (empty while still restoring). */
    failed(current: BoardPersistedState): SavedCard[] {
      if (!done) return [];
      const live = new Set(current.cards.map((c) => c.id));
      return [...pending.values()].filter((c) => !live.has(c.id));
    },
    /** The user gave these up: stop writing them back. */
    drop(cardIds: string[]): void {
      for (const id of cardIds) pending.delete(id);
    },
    /** What to write for the current board; null while still restoring. */
    snapshot(current: BoardPersistedState): BoardPersistedState | null {
      if (!done) return null;
      const live = new Set(current.cards.map((c) => c.id));
      const failed = [...pending.values()].filter((c) => !live.has(c.id));
      return failed.length ? { ...current, cards: [...current.cards, ...failed] } : current;
    },
  };
}
