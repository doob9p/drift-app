import { describe, expect, it } from "vitest";
import { createRestoreLedger } from "../src/renderer/board-restore.js";
import type { BoardPersistedState } from "../src/renderer/board-types.js";

const card = (id: string, extra: Record<string, unknown>) =>
  ({ id, x: 0, y: 0, w: 1, h: 1, z: 1, title: id, tabId: id, ...extra }) as unknown as BoardPersistedState["cards"][number];

const saved: BoardPersistedState = {
  cards: [
    card("local", { kind: "terminal" }),
    card("ssh", { kind: "terminal", sshSessionId: "s1" }),
    card("deleted-ssh", { kind: "terminal", sshSessionId: "gone" }),
    card("agent", { kind: "claude", cwd: "/p" }),
  ],
};

describe("board restore ledger", () => {
  it("writes nothing until restoring ends", () => {
    const ledger = createRestoreLedger();
    ledger.begin(saved, new Set(["s1"]));
    expect(ledger.snapshot({ cards: [] })).toBeNull();
  });

  it("keeps cards that did not reopen, except deleted SSH sessions", () => {
    const ledger = createRestoreLedger();
    ledger.begin(saved, new Set(["s1"]));
    ledger.restored("local");
    ledger.finish();
    const out = ledger.snapshot({ cards: [saved.cards[0]!] });
    expect(out?.cards.map((c) => c.id)).toEqual(["local", "ssh", "agent"]);
  });

  it("does not bring back a card that reopened and was then closed", () => {
    const ledger = createRestoreLedger();
    ledger.begin(saved, new Set(["s1"]));
    for (const c of saved.cards) ledger.restored(c.id);
    ledger.finish();
    expect(ledger.snapshot({ cards: [] })?.cards).toEqual([]);
  });
});

describe("failed cards", () => {
  it("lists them after restoring and stops saving the dropped ones", () => {
    const ledger = createRestoreLedger();
    ledger.begin(saved, new Set(["s1"]));
    ledger.restored("local");
    expect(ledger.failed({ cards: [] })).toEqual([]);
    ledger.finish();
    const failed = ledger.failed({ cards: [] }).map((c) => c.id);
    expect(failed).toEqual(["ssh", "agent"]);
    ledger.drop(failed);
    expect(ledger.snapshot({ cards: [] })).toEqual({ cards: [] });
  });
});
