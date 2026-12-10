import type { FlowDef, FlowEvent, FlowStepRunStatus } from "@drift/core";
import type { FlowRunner } from "./flow-runner";
import type { FlowsStore } from "./flows-store";

/**
 * MCP flow_* tools: let a Claude card list and run the user's Flows (deploy
 * pipelines) and read their progress. Approving an `approve` step is NOT
 * exposed — that stays a human click in Drift.
 */

type StepState = {
  id: string;
  label: string;
  status: FlowStepRunStatus;
  exitCode?: number | null;
  error?: string;
  /** Tail of live output, capped. */
  tail: string;
};

type RunState = {
  runId: string;
  flowId: string;
  flowName: string;
  status: "running" | "waiting" | "done" | "error" | "aborted";
  waitingFor?: string;
  error?: string;
  steps: StepState[];
  startedAt: number;
};

const TAIL_MAX = 4000;
const RUNS_MAX = 20;

export function createFlowMcp(deps: {
  store: FlowsStore;
  runner: FlowRunner;
  /** Put the Flow's card on the board so the user sees logs and can approve. */
  openCard?: (flowId: string) => Promise<{ cardId: string } | { error: string }>;
}) {
  const runs = new Map<string, RunState>();
  /** Events that arrive before track() (start() emits before it returns). */
  const early = new Map<string, FlowEvent[]>();

  function trim(): void {
    while (runs.size > RUNS_MAX) {
      const oldest = runs.keys().next().value;
      if (oldest === undefined) break;
      runs.delete(oldest);
    }
  }

  function track(flow: FlowDef, runId: string): void {
    runs.set(runId, {
      runId,
      flowId: flow.id,
      flowName: flow.name,
      status: "running",
      steps: flow.steps.map((s) => ({
        id: s.id,
        label: s.label,
        status: "pending",
        tail: "",
      })),
      startedAt: Date.now(),
    });
    trim();
    const buffered = early.get(runId);
    early.delete(runId);
    for (const ev of buffered ?? []) observe(ev);
  }

  /** Feed every FlowEvent here (from the runner's emit). */
  function observe(event: FlowEvent): void {
    const run = runs.get(event.runId);
    if (!run) {
      const list = early.get(event.runId) ?? [];
      if (list.length < 500) list.push(event);
      early.set(event.runId, list);
      if (early.size > RUNS_MAX) {
        const oldest = early.keys().next().value;
        if (oldest !== undefined) early.delete(oldest);
      }
      return;
    }
    const step =
      "stepId" in event ? run.steps.find((s) => s.id === event.stepId) : undefined;
    switch (event.type) {
      case "step":
        if (step) {
          step.status = event.status;
          step.exitCode = event.exitCode;
          step.error = event.error;
          if (event.output && !step.tail) step.tail = event.output.slice(-TAIL_MAX);
        }
        if (run.status === "waiting" && event.status !== "waiting") {
          run.status = "running";
          run.waitingFor = undefined;
        }
        break;
      case "output":
        if (step) step.tail = (step.tail + event.chunk).slice(-TAIL_MAX);
        break;
      case "waiting":
        run.status = "waiting";
        run.waitingFor = event.label;
        if (step) step.status = "waiting";
        break;
      case "finished":
        run.status = event.status;
        run.error = event.error;
        run.waitingFor = undefined;
        break;
      case "aborted":
        run.status = "aborted";
        run.waitingFor = undefined;
        break;
      default:
        break;
    }
  }

  function describe(run: RunState): string {
    const head = `Run ${run.runId} · ${run.flowName} · ${run.status}`;
    const lines = run.steps.map((s, i) => {
      const code = s.exitCode != null && s.exitCode !== 0 ? ` (exit ${s.exitCode})` : "";
      const err = s.error ? ` — ${s.error}` : "";
      return `${i + 1}. [${s.status}] ${s.label}${code}${err}`;
    });
    let out = [head, ...lines].join("\n");
    if (run.status === "waiting") {
      out +=
        `\n\nWaiting for the user to approve "${run.waitingFor ?? "a step"}" in Drift. ` +
        "Do not try to approve it yourself: tell the user and poll flow_status.";
    }
    // Show output of the running step, or the failed one.
    const focus =
      run.steps.find((s) => s.status === "fail") ??
      run.steps.find((s) => s.status === "running" || s.status === "waiting");
    if (focus?.tail.trim()) {
      out += `\n\nOutput of "${focus.label}" (last part):\n${focus.tail.trim()}`;
    }
    if (run.error && run.status === "error") out += `\n\nError: ${run.error}`;
    return out;
  }

  async function handle(
    fromCardId: string,
    tool: string,
    args: unknown
  ): Promise<{ result: string } | { error: string }> {
    const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;

    if (tool === "flow_list") {
      const flows = await deps.store.list();
      if (!flows.length) return { result: "No flows yet. The user creates them in Drift's Flows tab." };
      return {
        result: flows
          .map(
            (f) =>
              `- ${f.name} (id ${f.id})${f.folder ? ` [${f.folder}]` : ""}: ` +
              f.steps.map((s) => `${s.kind}:${s.label}`).join(" → ")
          )
          .join("\n"),
      };
    }

    if (tool === "flow_run") {
      const key = String(a.flow ?? "").trim();
      if (!key) return { error: "flow (id or name) is required" };
      const flows = await deps.store.list();
      const lower = key.toLowerCase();
      const flow =
        flows.find((f) => f.id === key) ??
        flows.find((f) => f.name.toLowerCase() === lower) ??
        (flows.filter((f) => f.name.toLowerCase().includes(lower)).length === 1
          ? flows.find((f) => f.name.toLowerCase().includes(lower))
          : undefined);
      if (!flow) {
        return {
          error:
            `No single flow matches "${key}". Use flow_list and pass the exact id or name.`,
        };
      }
      let cardId = fromCardId;
      if (deps.openCard) {
        const opened = await deps.openCard(flow.id);
        if ("error" in opened) return { error: opened.error };
        cardId = opened.cardId;
      }
      const started = await deps.runner.start({ flowId: flow.id, cardId });
      if ("error" in started) return { error: started.error };
      track(flow, started.runId);
      return {
        result:
          `Started "${flow.name}" (run ${started.runId}). It runs in the background ` +
          "(builds can take ~10 minutes). Poll flow_status with this run id.",
      };
    }

    if (tool === "flow_status") {
      const runId = String(a.run ?? "").trim();
      const run = runId
        ? runs.get(runId)
        : [...runs.values()].sort((x, y) => y.startedAt - x.startedAt)[0];
      if (!run) return { error: "No such run. Start one with flow_run." };
      return { result: describe(run) };
    }

    if (tool === "flow_abort") {
      const runId = String(a.run ?? "").trim();
      if (!runId) return { error: "run is required" };
      const { stopped } = deps.runner.abort(runId);
      return { result: stopped.length ? `Stopped run ${runId}.` : "That run is not active." };
    }

    return { error: `Unknown flow tool: ${tool}` };
  }

  return { handle, observe, track };
}

export type FlowMcp = ReturnType<typeof createFlowMcp>;
