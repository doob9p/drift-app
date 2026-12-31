/**
 * Messages written while the CLI works. Drift holds them instead of typing them
 * into the CLI, so they can still be cancelled or moved ahead.
 */

/** How long a sent message may take to show as a running turn. */
export const SETTLE_MS = 5000;
/** The CLI is still redrawing right after Esc. */
const CANCEL_MS = 600;

export type Queued = {
  id: number;
  text: string;
  images: string[];
  /** The turn was stopped after this was written: only the user sends it now. */
  held: boolean;
};

export function createSendQueue() {
  let items: Queued[] = [];
  let ids = 0;
  let typing = false;
  /** When the last message was sent, until its turn shows as running. */
  let sentAt = 0;
  let notBefore = 0;

  const busy = (status: string | undefined, now: number) => {
    if (status === "running") {
      sentAt = 0;
      return true;
    }
    return typing || (!!sentAt && now - sentAt < SETTLE_MS);
  };
  const hold = () => {
    for (const item of items) item.held = true;
  };

  return {
    get items(): readonly Queued[] {
      return items;
    },
    add(text: string, images: string[]): Queued {
      const item = { id: ++ids, text, images, held: false };
      items.push(item);
      return item;
    },
    drop(id: number): void {
      items = items.filter((i) => i.id !== id);
    },
    hold,
    /** Puts one message next. The caller cancels the running turn first. */
    runNow(id: number, now: number): void {
      const item = items.find((i) => i.id === id);
      if (!item) return;
      item.held = false;
      items = [item, ...items.filter((i) => i !== item)];
      sentAt = 0;
      notBefore = now + CANCEL_MS;
    },
    busy,
    /** Around typing a message into the CLI. */
    begin(): void {
      typing = true;
    },
    end(now: number): void {
      typing = false;
      sentAt = now;
    },
    /** Takes the message to send now, if the CLI is ready for one. */
    next(at: { status: string | undefined; canType: boolean; now: number }): Queued | undefined {
      if (at.status === "error") hold();
      if (busy(at.status, at.now) || at.now < notBefore) return;
      if ((at.status !== "idle" && at.status !== "done") || !at.canType) return;
      const item = items.find((i) => !i.held);
      if (item) items = items.filter((i) => i !== item);
      return item;
    },
  };
}
