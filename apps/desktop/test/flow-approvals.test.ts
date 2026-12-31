import { describe, expect, it, vi } from "vitest";
import type { FlowDef, FlowEvent } from "@drift/core";
import { askBoth, createFlowApprovals } from "../electron/flow-approvals";
import { createFlowMcp } from "../electron/flow-mcp";

const approvals = () => createFlowApprovals({ onChange: () => {} });
const req = { cardId: "c", title: "Flow", detail: "npm run deploy", turnBound: true };
/** A Mac dialog nobody clicks: it only ends when it is closed. */
const idle = (seen: AbortSignal[]) => (signal: AbortSignal) => {
  seen.push(signal);
  return new Promise<boolean>(() => {});
};

describe("flow approvals", () => {
  it("takes the phone's answer and closes the Mac dialog", async () => {
    const a = approvals();
    const seen: AbortSignal[] = [];
    const result = askBoth(a, req, idle(seen));
    const [prompt] = a.list();
    expect(prompt).toMatchObject({ cardId: "c", kind: "permission", detail: "npm run deploy" });
    expect(a.answer(prompt!.id, { kind: "permission", allow: true })).toBe(true);
    await expect(result).resolves.toBe(true);
    expect(seen[0]!.aborted).toBe(true);
    expect(a.list()).toEqual([]);
  });

  it("takes the Mac's answer and withdraws the phone's", async () => {
    const a = approvals();
    let click!: (ok: boolean) => void;
    const result = askBoth(a, req, () => new Promise((r) => (click = r)));
    const id = a.list()[0]!.id;
    click(false);
    await expect(result).resolves.toBe(false);
    expect(a.answer(id, { kind: "permission", allow: true })).toBe(false);
  });

  it("counts a stopped turn or a gone tool call as no", async () => {
    const a = approvals();
    const stopped = askBoth(a, req, idle([]));
    a.stopTurn("c");
    await expect(stopped).resolves.toBe(false);
    const gone = new AbortController();
    const dropped = askBoth(a, { ...req, signal: gone.signal }, idle([]));
    gone.abort();
    await expect(dropped).resolves.toBe(false);
    expect(a.list()).toEqual([]);
  });

  it("shows hidden characters and ignores answers that are not yes or no", () => {
    const a = approvals();
    a.ask({ ...req, detail: "rm \u202e x" });
    const [p] = a.list();
    expect(p).toMatchObject({ detail: "rm \\u202e x" });
    expect(a.answer(p!.id, { kind: "plan" })).toBe(false);
    expect(a.list()).toHaveLength(1);
  });
});

const flow: FlowDef = {
  id: "f1",
  name: "Release",
  createdAt: "",
  updatedAt: "",
  steps: [
    { id: "s1", kind: "approve", label: "Publish?" },
    { id: "s2", kind: "local", label: "Publish", command: "npm publish" },
  ],
};

async function waitingRun() {
  const a = approvals();
  let emit!: (e: FlowEvent) => void;
  const runner = {
    async start() {
      emit({ type: "waiting", runId: "r1", flowId: "f1", stepId: "s1", label: "Publish?" } as FlowEvent);
      return { runId: "r1" };
    },
    approve: vi.fn(),
    abort: vi.fn(() => ({ stopped: ["r1"] })),
  };
  const mcp = createFlowMcp({
    store: { list: async () => [flow] },
    runner,
    confirmRun: async () => true,
    askStep: ({ cardId, rest }: { cardId: string; rest: FlowDef }) => a.ask({ cardId, title: "t", detail: rest.steps[0]!.command! }),
  } as never);
  emit = (e) => mcp.observe(e);
  await mcp.handle("claude-card", "flow_run", { flow: "f1" });
  return { a, runner, emit };
}

describe("approve steps on the phone", () => {
  it("offers the step on the Claude card and approves or stops the run", async () => {
    const yes = await waitingRun();
    expect(yes.a.list()[0]).toMatchObject({ cardId: "claude-card", detail: "npm publish" });
    yes.a.answer(yes.a.list()[0]!.id, { kind: "permission", allow: true });
    await Promise.resolve();
    expect(yes.runner.approve).toHaveBeenCalledWith("r1", "s1");

    const no = await waitingRun();
    no.a.answer(no.a.list()[0]!.id, { kind: "permission", allow: false });
    await Promise.resolve();
    expect(no.runner.abort).toHaveBeenCalledWith("r1");
  });

  it("goes away once the Mac answered, without touching the run", async () => {
    const run = await waitingRun();
    run.emit({ type: "step", runId: "r1", flowId: "f1", stepId: "s1", status: "ok" } as FlowEvent);
    await Promise.resolve();
    expect(run.a.list()).toEqual([]);
    expect(run.runner.approve).not.toHaveBeenCalled();
    expect(run.runner.abort).not.toHaveBeenCalled();
  });
});

describe("a run on the phone", () => {
  it("shows the card its latest run, its log, and lets only that card stop it", async () => {
    const { runner } = await waitingRun();
    const changed = vi.fn();
    const mcp = createFlowMcp({
      store: { list: async () => [flow] },
      runner: { ...runner, start: async () => ({ runId: "r2" }) },
      confirmRun: async () => true,
      onChange: changed,
    } as never);
    const send = (e: FlowEvent) => mcp.observe(e);
    await mcp.handle("claude-card", "flow_run", { flow: "f1" });
    send({ type: "step", runId: "r2", flowId: "f1", stepId: "s2", status: "running" } as FlowEvent);
    const calls = changed.mock.calls.length;
    send({ type: "output", runId: "r2", flowId: "f1", stepId: "s2", chunk: "uploading\n" } as FlowEvent);
    // Output is read on demand: it must not push the whole state each time.
    expect(changed.mock.calls.length).toBe(calls);
    expect(mcp.views()).toMatchObject([
      { runId: "r2", cardId: "claude-card", name: "Release", steps: [{ status: "pending" }, { status: "running" }] },
    ]);
    expect(mcp.stepLog("claude-card", "r2", "s2")).toBe("uploading");
    expect(mcp.stepLog("other-card", "r2", "s2")).toBeNull();
    expect(mcp.stop("other-card", "r2")).toBe(false);
    expect(mcp.stop("claude-card", "r2")).toBe(true);
    send({ type: "aborted", runId: "r2", flowId: "f1" } as FlowEvent);
    expect(mcp.views()[0]).toMatchObject({ status: "aborted", steps: [{}, { status: "stopped" }] });
  });
});
