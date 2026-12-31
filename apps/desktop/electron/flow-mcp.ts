import type { FlowDef, FlowEvent, FlowStepRunStatus } from "@drift/core";
import { newId, type SavedSession } from "@drift/core";
import type { FlowRunner } from "./flow-runner";
import { parseSharedSteps } from "./flow-share";
import type { FlowsStore } from "./flows-store";
import type { RemoteRun } from "../src/shared/remote-core";

/**
 * MCP flow_* tools: let a Claude card list, create, edit and run the user's
 * Flows (deploy pipelines) and read their progress. Created/edited flows are
 * never run automatically and cannot carry autoInputs (secrets). Approving an `approve` step is NOT
 * exposed — that stays a human click in Drift.
 */

type StepState = {
  id: string;
  label: string;
  status: FlowStepRunStatus;
  exitCode?: number | null;
  error?: string;
  startedAt?: number;
  endedAt?: number;
  /** Tail of live output, capped. */
  tail: string;
};

type RunState = {
  runId: string;
  /** The Claude card that started it, and the Flow as it was approved. */
  from: string;
  flow: FlowDef;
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

function normDir(p: string): string {
  return p.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function nested(a: string, b: string): boolean {
  return a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
}

/** True when the flow's projectDir (or, if unset, a local step's cwd) is the same as or nested with `project`. */
export function flowMatchesProject(flow: FlowDef, project: string): boolean {
  const p = normDir(project);
  if (!p) return false;
  if (flow.projectDir) return nested(normDir(flow.projectDir), p);
  return flow.steps.some(
    (s) => s.kind === "local" && s.cwd && nested(normDir(s.cwd), p)
  );
}

export function createFlowMcp(deps: {
  store: FlowsStore;
  runner: FlowRunner;
  /** Put the Flow's card on the board so the user sees logs and can approve. */
  openCard?: (flowId: string) => Promise<{ cardId: string } | { error: string }>;
  /** Ask the user before a run that Claude started. */
  confirmRun: (flow: FlowDef, fromCardId: string, signal?: AbortSignal) => Promise<boolean>;
  /**
   * Offer an approve step somewhere besides the Flow's card (the phone). `rest`
   * is what runs once it is approved. Claude can never answer it.
   */
  askStep?: (ask: { cardId: string; flow: FlowDef; label: string; rest: FlowDef }) => {
    answer: Promise<boolean | null>;
    close: () => void;
  };
  /** Saved SSH sessions, so steps can name one. */
  listSessions?: () => Promise<SavedSession[]> | SavedSession[];
  /** A run's steps or state moved (not its output). */
  onChange?: () => void;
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

  /** Open approve-step questions, by run and step. */
  const asking = new Map<string, () => void>();

  function closeAsk(runId: string, stepId?: string): void {
    for (const [key, close] of [...asking]) {
      if (stepId ? key !== `${runId}:${stepId}` : !key.startsWith(`${runId}:`)) continue;
      asking.delete(key);
      close();
    }
  }

  function askStep(run: RunState, stepId: string, label: string): void {
    const at = run.flow.steps.findIndex((s) => s.id === stepId);
    if (!deps.askStep || at < 0) return;
    closeAsk(run.runId, stepId);
    const rest = { ...run.flow, steps: run.flow.steps.slice(at + 1) };
    const q = deps.askStep({ cardId: run.from, flow: run.flow, label, rest });
    asking.set(`${run.runId}:${stepId}`, q.close);
    void q.answer.then((ok) => {
      if (ok === true) deps.runner.approve(run.runId, stepId);
      else if (ok === false) deps.runner.abort(run.runId);
    });
  }

  function track(flow: FlowDef, runId: string, from: string): void {
    runs.set(runId, {
      runId,
      from,
      flow,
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
    deps.onChange?.();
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
    if (event.type === "step" && event.status !== "waiting") closeAsk(run.runId, event.stepId);
    if (event.type === "finished" || event.type === "aborted") closeAsk(run.runId);
    switch (event.type) {
      case "step":
        if (step) {
          step.status = event.status;
          if (event.status === "running" || event.status === "waiting") step.startedAt ??= Date.now();
          else if (event.status !== "pending") step.endedAt ??= Date.now();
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
        askStep(run, event.stepId, event.label);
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
    if (event.type !== "output") deps.onChange?.();
  }

  /** The latest run of each Claude card, for a paired phone. */
  function views(): RemoteRun[] {
    const latest = new Map<string, RunState>();
    for (const run of runs.values()) latest.set(run.from, run);
    const now = Date.now();
    return [...latest.values()].map((run) => ({
      runId: run.runId,
      cardId: run.from,
      name: run.flowName,
      status: run.status,
      steps: run.steps.map((s) => {
        const cut = run.status === "aborted" && (s.status === "running" || s.status === "waiting");
        return {
          id: s.id,
          label: s.label,
          status: cut ? "stopped" : s.status,
          ...(s.exitCode ? { exitCode: s.exitCode } : {}),
          ...(s.startedAt && !cut ? { ms: (s.endedAt ?? now) - s.startedAt } : {}),
        };
      }),
    }));
  }

  /** null: not a run this card started. */
  function stepLog(cardId: string, runId: string, stepId: string): string | null {
    const run = runs.get(runId);
    if (!run || run.from !== cardId) return null;
    const step = run.steps.find((s) => s.id === stepId);
    return step ? [step.tail.trim(), step.error].filter(Boolean).join("\n") : null;
  }

  /** Stop from the phone: only a run the card started. */
  function stop(cardId: string, runId: string): boolean {
    if (runs.get(runId)?.from !== cardId) return false;
    return deps.runner.abort(runId).stopped.length > 0;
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
    if (run.status === "done") {
      const hasCheck = run.steps.some((s) => /check|verify|health|검증|확인|헬스/i.test(s.label));
      out += hasCheck
        ? "\n\nAll steps passed, including the verification step."
        : "\n\nAll steps finished, but this flow has no verification step. " +
          "Confirm the deploy yourself (health-check URL, version/commit, page text) before telling the user it is done.";
    }
    if (run.status === "error") {
      out += "\n\nThe deploy did NOT complete. Report the failing step to the user; do not re-run without asking.";
    }
    return out;
  }

  async function findFlow(
    key: string
  ): Promise<{ flow: FlowDef } | { error: string }> {
    const k = key.trim();
    if (!k) return { error: "flow (id or name) is required" };
    const flows = await deps.store.list();
    const lower = k.toLowerCase();
    const flow =
      flows.find((f) => f.id === k) ??
      flows.find((f) => f.name.toLowerCase() === lower) ??
      (flows.filter((f) => f.name.toLowerCase().includes(lower)).length === 1
        ? flows.find((f) => f.name.toLowerCase().includes(lower))
        : undefined);
    return flow
      ? { flow }
      : { error: `No single flow matches "${k}". Use flow_list and pass the exact id or name.` };
  }

  async function handle(
    fromCardId: string,
    tool: string,
    args: unknown,
    signal?: AbortSignal
  ): Promise<{ result: string } | { error: string }> {
    const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;

    if (tool === "flow_list") {
      const all = await deps.store.list();
      if (!all.length) return { result: "No flows yet. Create one with flow_create." };
      const project = typeof a.project === "string" ? a.project.trim() : "";
      const flows = project ? all.filter((f) => flowMatchesProject(f, project)) : all;
      if (!flows.length) {
        return {
          result:
            `No flow is linked to ${project}. Flows: ${all.map((f) => f.name).join(", ")}. ` +
            "Ask the user which one deploys this project, then link it with flow_update (projectDir).",
        };
      }
      return {
        result: flows
          .map(
            (f) =>
              `- ${f.name} (id ${f.id})${f.folder ? ` [${f.folder}]` : ""}` +
              `${f.projectDir ? ` {project ${f.projectDir}}` : ""}: ` +
              f.steps.map((s) => `${s.kind}:${s.label}`).join(" → ")
          )
          .join("\n"),
      };
    }

    if (tool === "flow_get") {
      const flow = await findFlow(String(a.flow ?? ""));
      if ("error" in flow) return flow;
      const sessions = deps.listSessions ? await deps.listSessions() : [];
      const steps = flow.flow.steps.map((s) => {
        const { id: _id, sessionId, autoInputs, ...rest } = s;
        const name = sessions.find((x) => x.id === sessionId)?.name;
        return { ...rest, ...(name ? { session: name } : {}), ...(autoInputs?.length ? { hasAutoInputs: true } : {}) };
      });
      return {
        result: JSON.stringify(
          {
            id: flow.flow.id,
            name: flow.flow.name,
            ...(flow.flow.projectDir ? { projectDir: flow.flow.projectDir } : {}),
            steps,
          },
          null,
          2
        ),
      };
    }

    if (tool === "flow_create" || tool === "flow_update") {
      const sessions = deps.listSessions ? await deps.listSessions() : [];
      const stepsIn = Array.isArray(a.steps) ? (a.steps as unknown[]) : null;
      const parsed = stepsIn ? parseSharedSteps(stepsIn, sessions, newId) : null;
      if (parsed && !parsed.steps.length) {
        return { error: "steps must be a non-empty array of {kind, label, ...} objects (kind: local | ssh | upload | approve)." };
      }
      const hasProjectDir = typeof a.projectDir === "string";
      const projectDir = hasProjectDir ? String(a.projectDir).trim() : "";
      let saved: FlowDef;
      if (tool === "flow_create") {
        const name = String(a.name ?? "").trim();
        if (!name) return { error: "name is required" };
        if (!parsed) return { error: "steps is required" };
        saved = await deps.store.upsert({
          name,
          steps: parsed.steps,
          ...(hasProjectDir ? { projectDir } : {}),
        });
      } else {
        const found = await findFlow(String(a.flow ?? ""));
        if ("error" in found) return found;
        const name = typeof a.name === "string" && a.name.trim() ? a.name.trim() : found.flow.name;
        if (!parsed && name === found.flow.name && !hasProjectDir) {
          return { error: "Pass name, steps and/or projectDir to change." };
        }
        saved = await deps.store.upsert({
          id: found.flow.id,
          name,
          // Keep the stored steps (and their autoInputs) unless new steps are given.
          steps: parsed ? parsed.steps : found.flow.steps,
          ...(hasProjectDir ? { projectDir } : {}),
        });
      }
      let note = "";
      if (deps.openCard) {
        const opened = await deps.openCard(saved.id);
        note = "error" in opened
          ? ` (not shown on the board: ${opened.error})`
          : " It is on the board; the user reviews it there. It was not run.";
      }
      let warn = "";
      if (parsed?.missingSessions) {
        const names = sessions.map((s) => s.name).join(", ") || "none saved";
        warn =
          `\n${parsed.missingSessions} ssh/upload step(s) have no matching SSH session` +
          (parsed.unknownSessions.length ? ` (unknown: ${parsed.unknownSessions.join(", ")})` : "") +
          `. The user must pick one before it can run. Saved sessions: ${names}.`;
      }
      return {
        result: `${tool === "flow_create" ? "Created" : "Updated"} flow "${saved.name}" (id ${saved.id}), ${saved.steps.length} step(s).${note}${warn}`,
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
      const approved = JSON.stringify(flow.steps);
      if (!(await deps.confirmRun(flow, fromCardId, signal))) {
        return { error: "The user did not approve this run." };
      }
      // The Flow may have been edited while the dialog was open.
      const current = (await deps.store.list()).find((f) => f.id === flow.id);
      if (!current || JSON.stringify(current.steps) !== approved) {
        return { error: "The Flow changed while waiting for approval, so it was not run." };
      }
      let cardId = fromCardId;
      if (deps.openCard) {
        const opened = await deps.openCard(flow.id);
        if ("error" in opened) return { error: opened.error };
        cardId = opened.cardId;
      }
      const started = await deps.runner.start({ flowId: flow.id, cardId });
      if ("error" in started) return { error: started.error };
      track(flow, started.runId, fromCardId);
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

  return { handle, observe, track, views, stepLog, stop };
}

export type FlowMcp = ReturnType<typeof createFlowMcp>;
