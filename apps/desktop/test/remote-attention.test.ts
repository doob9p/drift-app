import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAttentionTracker } from "../electron/remote/attention";
import { markSeen, unseen } from "../src/remote/unseen";
import type { RemoteCard } from "../src/shared/remote-core";

const at = (status: string, asking = false, cardId = "c1") => ({ cardId, status, asking });

describe("attention tracker", () => {
  it("numbers what a card did, and is silent about what was there before", () => {
    const t = createAttentionTracker();
    t.feed([at("done")], 1000);
    expect(t.of("c1")).toBeUndefined();
    t.feed([at("running")], 1001);
    expect(t.of("c1")).toBeUndefined();
    t.feed([at("done")], 1002);
    expect(t.of("c1")).toEqual({ kind: "done", id: 1002 });
    // Fed again without a change, and looked at on the Mac: still the same one.
    t.feed([at("done")], 2000);
    t.feed([at("idle")], 2001);
    expect(t.of("c1")).toEqual({ kind: "done", id: 1002 });
  });

  it("drops it when the agent goes on or a question is taken back", () => {
    const t = createAttentionTracker();
    t.feed([at("running")], 1);
    t.feed([at("running", true)], 2);
    expect(t.of("c1")?.kind).toBe("waiting");
    t.feed([at("running")], 3);
    expect(t.of("c1")).toBeUndefined();
    t.feed([at("waiting")], 4);
    t.feed([at("idle")], 5);
    expect(t.of("c1")).toBeUndefined();
  });

  it("never gives two events one number, and forgets a closed card", () => {
    const t = createAttentionTracker();
    t.feed([at("running"), at("running", false, "c2")], 5);
    t.feed([at("done"), at("error", false, "c2")], 5);
    expect(t.of("c1")!.id).not.toBe(t.of("c2")!.id);
    t.feed([at("error", false, "c2")], 6);
    expect(t.of("c1")).toBeUndefined();
  });
});

describe("unseen on the phone", () => {
  let saved: Record<string, string>;
  beforeEach(() => {
    saved = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => saved[k] ?? null,
      setItem: (k: string, v: string) => void (saved[k] = v),
    });
    return () => vi.unstubAllGlobals();
  });
  const card = (cardId: string, id?: number): RemoteCard => ({
    cardId, title: "", folder: "", agent: "claude", status: "done",
    ...(id ? { attention: { kind: "done" as const, id } } : {}),
  });

  it("stays until the chat is opened, and a later answer shows again", () => {
    expect(unseen(card("a"))).toBeNull();
    expect(unseen(card("a", 1))).toBe("done");
    markSeen(card("a", 1), [card("a", 1)]);
    expect(unseen(card("a", 1))).toBeNull();
    expect(unseen(card("a", 2))).toBe("done");
  });

  it("keeps the other open cards and drops the closed ones", () => {
    for (const id of ["a", "gone"]) markSeen(card(id, 1), [card("a", 1), card("gone", 1)]);
    markSeen(card("b", 2), [card("a", 1), card("b", 2)]);
    expect(JSON.parse(saved["drift-seen"]!)).toEqual({ a: 1, b: 2 });
  });

  it("reads broken storage as nothing seen", () => {
    saved["drift-seen"] = "{";
    expect(unseen(card("a", 1))).toBe("done");
  });
});
