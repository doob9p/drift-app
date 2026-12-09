import { describe, expect, it } from "vitest";
import { IDLE_STALL_MS, START_STALL_MS, leadStall } from "../src/renderer/agent-stall";

const me = (t: number) => ({ author: "me", createdAt: t });
const lead = (t: number) => ({ author: "lead", createdAt: t });
const agent = (t: number) => ({ author: "a1", createdAt: t });

describe("leadStall", () => {
  it("flags a coordinator that never spoke", () => {
    expect(leadStall([me(1000)], [])).toEqual({ kind: "start", at: 1000 + START_STALL_MS });
  });

  it("is quiet when the coordinator spoke last", () => {
    expect(leadStall([me(1), lead(2)], [])).toBeNull();
    expect(leadStall([], [])).toBeNull();
  });

  it("waits while agents are still working", () => {
    expect(leadStall([me(1), lead(2), agent(3)], [{ status: "working" }])).toBeNull();
    expect(leadStall([me(1), lead(2), agent(3)], [{ status: "pending" }])).toBeNull();
  });

  it("flags an unanswered result once agents are done", () => {
    expect(leadStall([me(1), lead(2), agent(3)], [{ status: "done" }])).toEqual({ kind: "idle", at: 3 + IDLE_STALL_MS });
    expect(leadStall([me(1), lead(2), agent(3)], [{ status: "needs_confirm" }])).toEqual({ kind: "idle", at: 3 + IDLE_STALL_MS });
  });

  it("still flags a start stall even if a job exists", () => {
    expect(leadStall([me(5)], [{ status: "pending" }])?.kind).toBe("start");
  });
});
