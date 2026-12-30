/**
 * Claude Code's own subagents (the Agent tool) as seen through hooks, so a
 * Claude card can show them. Pure: no DOM, no timers.
 *
 * Hook facts this relies on (Claude Code 2.1):
 * - PreToolUse(Agent) carries tool_input.description and tool_use_id, no agent id yet.
 * - SubagentStart carries agent_id and agent_type only.
 * - Hooks fired from inside a subagent carry its agent_id.
 * - PostToolUse(Agent) carries tool_response.agentId + description (a background
 *   launch answers at once with status "async_launched"; a foreground one at the end).
 * - SubagentStop carries agent_id.
 */

export type ClaudeSubagentStatus = "running" | "waiting" | "done" | "error";

export type ClaudeSubagentRun = {
  id: string;
  type: string;
  label: string;
  status: ClaudeSubagentStatus;
  startedAt: number;
  endedAt?: number;
  /** Last tool the subagent called, e.g. "Edit gltf-engine.ts". */
  lastTool?: string;
  toolUseId?: string;
  /** Tied to an Agent tool call; internal subagents never are and stay hidden. */
  linked: boolean;
};

export type ClaudeSubagentState = {
  runs: ClaudeSubagentRun[];
  /** Agent tool calls whose subagent has not started yet (oldest first). */
  pending: { toolUseId: string; label: string }[];
};

/**
 * A hook about one of Claude Code's own subagents: SubagentStart/Stop, or any
 * hook fired from inside one (it carries agent_id). It reports the subagent's
 * work, not the parent turn's.
 */
export function isSubagentHook(event: string, raw: unknown): boolean {
  const e = event.toLowerCase();
  if (e === "subagentstart" || e === "subagentstop") return true;
  if (!raw || typeof raw !== "object") return false;
  const id = (raw as Record<string, unknown>).agent_id;
  return typeof id === "string" && id !== "";
}

export function emptySubagentState(): ClaudeSubagentState {
  return { runs: [], pending: [] };
}

const AGENT_TOOLS = new Set(["Agent", "Task"]);
const MAX_RUNS = 30;

function obj(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function baseName(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

/** One short line for a tool call: name plus its most telling argument. */
export function summarizeTool(name: string, input: unknown): string {
  const short = name.startsWith("mcp__") ? name.split("__").slice(2).join("__") || name : name;
  const i = obj(input);
  if (!i) return short;
  const file = str(i.file_path) ?? str(i.notebook_path);
  if (file) return clip(`${short} ${baseName(file)}`, 80);
  const cmd = str(i.command);
  if (cmd) return clip(`${short} ${cmd.split("\n")[0]}`, 80);
  const pattern = str(i.pattern);
  if (pattern) return clip(`${short} ${pattern}`, 80);
  const url = str(i.url);
  if (url) {
    try {
      return clip(`${short} ${new URL(url).host}`, 80);
    } catch {
      return clip(`${short} ${url}`, 80);
    }
  }
  const query = str(i.query) ?? str(i.description);
  if (query) return clip(`${short} ${query}`, 80);
  return short;
}

function patchRun(
  state: ClaudeSubagentState,
  id: string,
  patch: (r: ClaudeSubagentRun) => ClaudeSubagentRun | null
): ClaudeSubagentState {
  const idx = state.runs.findIndex((r) => r.id === id);
  if (idx < 0) return state;
  const next = patch(state.runs[idx]);
  if (!next) return state;
  const runs = state.runs.slice();
  runs[idx] = next;
  return { ...state, runs };
}

function finished(r: ClaudeSubagentRun): boolean {
  return r.status === "done" || r.status === "error";
}

/**
 * Fold one hook into the card's subagent state. Returns the same object when
 * nothing changed, so callers can skip a redraw.
 */
export function reduceSubagentHook(
  state: ClaudeSubagentState,
  event: string,
  raw: unknown,
  now: number
): ClaudeSubagentState {
  const o = obj(raw);
  if (!o) return state;
  const e = event.toLowerCase();
  const agentId = str(o.agent_id);
  const toolName = str(o.tool_name);
  const toolUseId = str(o.tool_use_id);
  const isAgentTool = !!toolName && AGENT_TOOLS.has(toolName);

  if (e === "sessionstart") {
    if (str(o.source) === "compact") return state;
    return state.runs.length || state.pending.length ? emptySubagentState() : state;
  }

  if (e === "sessionend") {
    if (!state.runs.some((r) => !finished(r))) return state;
    return {
      runs: state.runs.map((r) => (finished(r) ? r : { ...r, status: "done", endedAt: now })),
      pending: [],
    };
  }

  if (e === "userpromptsubmit" && !agentId) {
    // A background agent's finish arrives as a prompt; it is not the user's.
    const prompt = typeof o.prompt === "string" ? o.prompt : "";
    if (prompt.trimStart().startsWith("<task-notification>")) {
      const id = /<task-id>([^<]+)<\/task-id>/.exec(prompt)?.[1]?.trim();
      const st = /<status>([^<]+)<\/status>/.exec(prompt)?.[1]?.trim().toLowerCase();
      if (!id || !st) return state;
      const failed = st === "failed" || st === "killed" || st === "error";
      return patchRun(state, id, (r) => {
        if (failed) return r.status === "error" ? null : { ...r, status: "error", endedAt: r.endedAt ?? now };
        return finished(r) ? null : { ...r, status: "done", endedAt: now };
      });
    }
    // A new prompt from the user: what finished last turn is old news.
    const runs = state.runs.filter((r) => !finished(r));
    if (runs.length === state.runs.length && !state.pending.length) return state;
    return { runs, pending: [] };
  }

  if (e === "pretooluse" && isAgentTool && toolUseId) {
    const input = obj(o.tool_input);
    const label = str(input?.description) ?? str(input?.subagent_type) ?? "Agent";
    if (state.pending.some((p) => p.toolUseId === toolUseId)) return state;
    return { ...state, pending: [...state.pending, { toolUseId, label }] };
  }

  if (e === "subagentstart" && agentId) {
    // A finished agent the parent sent another message to runs again.
    const known = state.runs.find((r) => r.id === agentId);
    if (known) {
      return patchRun(state, agentId, (r) =>
        finished(r) ? { ...r, status: "running", startedAt: now, endedAt: undefined } : null
      );
    }
    const [claim, ...rest] = state.pending;
    const run: ClaudeSubagentRun = {
      id: agentId,
      type: str(o.agent_type) ?? "agent",
      label: claim?.label ?? str(o.agent_type) ?? "agent",
      status: "running",
      startedAt: now,
      toolUseId: claim?.toolUseId,
      linked: !!claim,
    };
    let runs = [...state.runs, run];
    if (runs.length > MAX_RUNS) {
      const drop = runs.findIndex(finished);
      runs = drop >= 0 ? runs.filter((_, i) => i !== drop) : runs.slice(1);
    }
    return { runs, pending: claim ? rest : state.pending };
  }

  if (e === "subagentstop" && agentId) {
    return patchRun(state, agentId, (r) =>
      finished(r) ? null : { ...r, status: "done", endedAt: now }
    );
  }

  if ((e === "posttooluse" || e === "posttoolusefailure") && isAgentTool) {
    const failed = e === "posttoolusefailure";
    const res = obj(o.tool_response);
    const input = obj(o.tool_input);
    const resId = str(res?.agentId);
    const label = str(res?.description) ?? str(input?.description);
    const pending = toolUseId
      ? state.pending.filter((p) => p.toolUseId !== toolUseId)
      : state.pending;
    const target =
      (resId && state.runs.find((r) => r.id === resId)) ||
      (toolUseId && state.runs.find((r) => r.toolUseId === toolUseId)) ||
      undefined;
    if (!target) return pending.length === state.pending.length ? state : { ...state, pending };
    const background = str(res?.status) === "async_launched";
    const next: ClaudeSubagentRun = {
      ...target,
      label: label ?? target.label,
      toolUseId: toolUseId ?? target.toolUseId,
      linked: true,
    };
    if (failed && !finished(target)) {
      next.status = "error";
      next.endedAt = now;
    } else if (!failed && !background && !finished(target)) {
      next.status = "done";
      next.endedAt = now;
    }
    return patchRun({ ...state, pending }, target.id, () => next);
  }

  if (agentId && e === "pretooluse" && toolName) {
    const lastTool = summarizeTool(toolName, o.tool_input);
    return patchRun(state, agentId, (r) =>
      finished(r)
        ? null
        : { ...r, lastTool, status: r.status === "waiting" ? "running" : r.status }
    );
  }

  if (agentId && (e.includes("notification") || e.includes("permission"))) {
    return patchRun(state, agentId, (r) =>
      finished(r) || r.status === "waiting" ? null : { ...r, status: "waiting" }
    );
  }

  return state;
}

/** Runs worth showing (tied to an Agent tool call), oldest first. */
export function visibleSubagents(state: ClaudeSubagentState): ClaudeSubagentRun[] {
  return state.runs.filter((r) => r.linked);
}

/** A subagent is still at work (it may outlive the parent's turn). Waiting on the user does not count. */
export function hasRunningSubagent(state: ClaudeSubagentState): boolean {
  return visibleSubagents(state).some((r) => r.status === "running");
}

export type SubagentSummary = {
  total: number;
  finished: number;
  /** Strongest state across runs: error > waiting > running > done. */
  status: ClaudeSubagentStatus;
  /** Last end time once every run is finished. */
  settledAt?: number;
};

export function summarizeSubagents(runs: ClaudeSubagentRun[]): SubagentSummary | null {
  if (!runs.length) return null;
  const fin = runs.filter(finished);
  const status: ClaudeSubagentStatus = runs.some((r) => r.status === "error")
    ? "error"
    : runs.some((r) => r.status === "waiting")
      ? "waiting"
      : runs.some((r) => r.status === "running")
        ? "running"
        : "done";
  const settledAt =
    fin.length === runs.length ? Math.max(...fin.map((r) => r.endedAt ?? 0)) : undefined;
  return { total: runs.length, finished: fin.length, status, settledAt };
}

/** "4:12" / "1:02:09" from milliseconds. */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
