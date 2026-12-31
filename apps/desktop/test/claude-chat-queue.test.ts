import { describe, expect, it } from "vitest";
import { createSendQueue, SETTLE_MS } from "../src/renderer/claude-chat-queue";

const idle = (now = 100_000) => ({ status: "done", canType: true, now });
const texts = (q: ReturnType<typeof createSendQueue>) => q.items.map((i) => i.text);

describe("chat send queue", () => {
  it("sends one message at a time when the turn ends", () => {
    const q = createSendQueue();
    q.add("a", []);
    q.add("b", []);
    expect(q.next({ ...idle(), status: "running" })).toBeUndefined();
    expect(q.next(idle())?.text).toBe("a");
    q.begin();
    expect(q.next(idle())).toBeUndefined();
    q.end(100_000);
    // The status has not turned to running yet.
    expect(q.next(idle(100_100))).toBeUndefined();
    q.next({ ...idle(100_200), status: "running" });
    expect(q.next(idle(100_300))?.text).toBe("b");
  });

  it("does not wait forever for a turn that never reported running", () => {
    const q = createSendQueue();
    q.begin();
    q.end(100_000);
    q.add("a", []);
    expect(q.next(idle(100_000 + SETTLE_MS))?.text).toBe("a");
  });

  it("never types over a menu or a question", () => {
    const q = createSendQueue();
    q.add("a", []);
    expect(q.next({ ...idle(), status: "waiting" })).toBeUndefined();
    expect(q.next({ ...idle(), canType: false })).toBeUndefined();
    expect(texts(q)).toEqual(["a"]);
  });

  it("keeps what was queued before a stop, but not what is queued after", () => {
    const q = createSendQueue();
    q.add("old", []);
    q.hold();
    expect(q.next(idle())).toBeUndefined();
    q.add("new", []);
    expect(q.next(idle())?.text).toBe("new");
    expect(texts(q)).toEqual(["old"]);
  });

  it("keeps the queue after an API error", () => {
    const q = createSendQueue();
    q.add("a", []);
    q.next({ ...idle(), status: "error" });
    expect(q.next(idle())).toBeUndefined();
    expect(texts(q)).toEqual(["a"]);
  });

  it("runs the chosen message first, after the cancelled turn has settled", () => {
    const q = createSendQueue();
    q.add("a", []);
    const b = q.add("b", []);
    q.hold();
    q.runNow(b.id, 100_000);
    expect(q.next(idle(100_000))).toBeUndefined();
    expect(q.next(idle(101_000))?.text).toBe("b");
    expect(texts(q)).toEqual(["a"]);
  });

  it("cancels a queued message", () => {
    const q = createSendQueue();
    const a = q.add("a", []);
    q.drop(a.id);
    expect(q.next(idle())).toBeUndefined();
  });

  it("is busy while working, typing, or just after a send", () => {
    const q = createSendQueue();
    expect(q.busy("done", 0)).toBe(false);
    expect(q.busy("running", 0)).toBe(true);
    q.begin();
    expect(q.busy("done", 0)).toBe(true);
    q.end(100_000);
    expect(q.busy("done", 100_001)).toBe(true);
    expect(q.busy("done", 100_000 + SETTLE_MS)).toBe(false);
  });
});
