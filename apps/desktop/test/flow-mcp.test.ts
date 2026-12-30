import { describe, expect, it } from "vitest";
import type { FlowDef, FlowEvent } from "@drift/core";
import { createFlowMcp, flowMatchesProject } from "../electron/flow-mcp";

const flow: FlowDef = {
  id: "f1",
  name: "Release",
  createdAt: "",
  updatedAt: "",
  steps: [
    { id: "s1", kind: "local", label: "Build" },
    { id: "s2", kind: "approve", label: "Publish?" },
  ],
};

function setup(approve = true, onConfirm?: () => void) {
  let events: ((e: FlowEvent) => void) | null = null;
  const runner = {
    async start() {
      // Like the real runner: events fire before start() returns.
      events?.({ type: "started", runId: "r1", flowId: "f1" });
      events?.({ type: "step", runId: "r1", flowId: "f1", stepId: "s1", status: "running" });
      return { runId: "r1" };
    },
    abort: () => ({ stopped: ["r1"] }),
  };
  const store = { list: async () => [flow] };
  const opened: string[] = [];
  const mcp = createFlowMcp({
    store,
    runner,
    confirmRun: async () => {
      onConfirm?.();
      return approve;
    },
    openCard: async (id: string) => {
      opened.push(id);
      return { cardId: "card-" + id };
    },
  } as never);
  (mcp as unknown as { opened: string[] }).opened = opened;
  events = (e) => mcp.observe(e);
  return mcp;
}

describe("flow-mcp", () => {
  it("keeps events that arrive before the run is tracked", async () => {
    const mcp = setup();
    await mcp.handle("c", "flow_run", { flow: "release" });
    const r = (await mcp.handle("c", "flow_status", {})) as { result: string };
    expect(r.result).toContain("[running] Build");
  });

  it("places the flow card on the board before running", async () => {
    const mcp = setup();
    await mcp.handle("c", "flow_run", { flow: "release" });
    expect((mcp as unknown as { opened: string[] }).opened).toEqual(["f1"]);
  });

  it("reports an approve wait and tells Claude not to approve", async () => {
    const mcp = setup();
    await mcp.handle("c", "flow_run", { flow: "f1" });
    mcp.observe({ type: "step", runId: "r1", flowId: "f1", stepId: "s1", status: "ok" });
    mcp.observe({ type: "waiting", runId: "r1", flowId: "f1", stepId: "s2", label: "Publish?" });
    const r = (await mcp.handle("c", "flow_status", { run: "r1" })) as { result: string };
    expect(r.result).toContain("waiting");
    expect(r.result).toContain("Do not try to approve");
  });

  it("does not run a flow the user did not approve", async () => {
    const mcp = setup(false);
    const r = await mcp.handle("c", "flow_run", { flow: "f1" });
    expect("error" in r).toBe(true);
    expect((mcp as unknown as { opened: string[] }).opened).toEqual([]);
  });

  it("does not run a flow edited while the approval was open", async () => {
    const original = flow.steps;
    const mcp = setup(true, () => {
      flow.steps = [{ id: "s1", kind: "local", label: "Build", command: "other" }];
    });
    const r = await mcp.handle("c", "flow_run", { flow: "f1" });
    flow.steps = original;
    expect("error" in r).toBe(true);
  });

  it("rejects an unknown flow", async () => {
    const mcp = setup();
    const r = await mcp.handle("c", "flow_run", { flow: "nope" });
    expect("error" in r).toBe(true);
  });

  it("matches flows to a project by projectDir, else by local step cwd", () => {
    const withDir: FlowDef = { ...flow, projectDir: "/w/afin-admin" };
    expect(flowMatchesProject(withDir, "/w/afin-admin/")).toBe(true);
    expect(flowMatchesProject(withDir, "/w/afin-admin/src")).toBe(true);
    expect(flowMatchesProject(withDir, "/w/other")).toBe(false);
    const byCwd: FlowDef = {
      ...flow,
      steps: [{ id: "a", kind: "local", label: "b", cwd: "/w/afin-admin" }],
    };
    expect(flowMatchesProject(byCwd, "/w/afin-admin")).toBe(true);
    expect(flowMatchesProject(byCwd, "/w/afin-adminx")).toBe(false);
  });

  it("flow_list filters by project and explains when none match", async () => {
    const mcp = setup();
    const none = (await mcp.handle("c", "flow_list", { project: "/w/x" })) as { result: string };
    expect(none.result).toContain("No flow is linked");
  });

  it("asks for verification when a finished flow has no verify step", async () => {
    const mcp = setup();
    await mcp.handle("c", "flow_run", { flow: "f1" });
    mcp.observe({ type: "finished", runId: "r1", flowId: "f1", status: "done" });
    const r = (await mcp.handle("c", "flow_status", { run: "r1" })) as { result: string };
    expect(r.result).toContain("no verification step");
  });
});
