import os from "node:os";
import type { FlowDef, FlowStep, SavedSession } from "@drift/core";

/** Clipboard prefix for a shared flow. */
export const FLOW_SHARE_PREFIX = "drift-flow:";

type SharedStep = Omit<FlowStep, "id" | "sessionId" | "autoInputs"> & {
  /** Saved SSH session name (ids differ per machine). */
  session?: string;
};

type SharedFlow = { v: 1; name: string; steps: SharedStep[] };

const KINDS = new Set(["local", "ssh", "approve", "upload"]);

function toShared(p: string | undefined, home: string): string | undefined {
  if (!p) return p;
  return p === home || p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p;
}

function fromShared(p: string | undefined, home: string): string | undefined {
  if (!p) return p;
  if (p === "~") return home;
  return p.startsWith("~/") ? `${home}${p.slice(1)}` : p;
}

/**
 * Build the clipboard text for a flow. Machine-specific or secret values are
 * left out: step ids, SSH session ids (replaced by the session name) and
 * auto-typed inputs (may hold account names or passwords).
 */
export function encodeFlowShare(
  flow: FlowDef,
  sessions: SavedSession[],
  home = os.homedir()
): string {
  const steps: SharedStep[] = flow.steps.map((s) => {
    const out: SharedStep = { kind: s.kind, label: s.label };
    if (s.command !== undefined) out.command = s.command;
    const cwd = toShared(s.cwd, home);
    if (cwd) out.cwd = cwd;
    if (s.paths?.length) out.paths = s.paths.map((p) => toShared(p, home)!);
    if (s.remoteDir) out.remoteDir = s.remoteDir;
    if (s.timeoutMs !== undefined) out.timeoutMs = s.timeoutMs;
    if (s.sessionId) {
      const name = sessions.find((x) => x.id === s.sessionId)?.name;
      if (name) out.session = name;
    }
    return out;
  });
  const payload: SharedFlow = { v: 1, name: flow.name, steps };
  return `${FLOW_SHARE_PREFIX}${JSON.stringify(payload)}`;
}

export type DecodedFlowShare = {
  name: string;
  steps: FlowStep[];
  /** ssh / upload steps with no matching saved session on this machine. */
  missingSessions: number;
};

/**
 * Turn loosely-typed step objects (clipboard text, or a Claude tool call) into
 * FlowSteps. `session` may be a saved session name or id. autoInputs are never
 * accepted here, so secrets cannot arrive this way.
 */
export function parseSharedSteps(
  input: unknown[],
  sessions: SavedSession[],
  newStepId: () => string,
  home = os.homedir()
): { steps: FlowStep[]; missingSessions: number; unknownSessions: string[] } {
  let missingSessions = 0;
  const unknownSessions: string[] = [];
  const steps: FlowStep[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    if (typeof s.kind !== "string" || !KINDS.has(s.kind)) continue;
    const step: FlowStep = {
      id: newStepId(),
      kind: s.kind as FlowStep["kind"],
      label: typeof s.label === "string" && s.label.trim() ? s.label.trim() : s.kind,
    };
    if (typeof s.command === "string") step.command = s.command;
    if (typeof s.cwd === "string" && s.cwd.trim()) step.cwd = fromShared(s.cwd.trim(), home);
    if (Array.isArray(s.paths)) {
      step.paths = s.paths
        .filter((p): p is string => typeof p === "string" && p.trim() !== "")
        .map((p) => fromShared(p.trim(), home)!);
    }
    if (typeof s.remoteDir === "string" && s.remoteDir.trim()) {
      step.remoteDir = s.remoteDir.trim();
    }
    if (typeof s.timeoutMs === "number" && Number.isFinite(s.timeoutMs)) {
      step.timeoutMs = s.timeoutMs;
    }
    if (step.kind === "ssh" || step.kind === "upload") {
      const want = typeof s.session === "string" ? s.session.trim() : "";
      const match = want
        ? sessions.find((x) => x.id === want) ??
          sessions.find((x) => x.name.trim().toLowerCase() === want.toLowerCase())
        : undefined;
      if (match) step.sessionId = match.id;
      else {
        missingSessions += 1;
        if (want) unknownSessions.push(want);
      }
    }
    steps.push(step);
  }
  return { steps, missingSessions, unknownSessions };
}

/** Parse clipboard text from encodeFlowShare. Null when it is not a shared flow. */
export function decodeFlowShare(
  text: string,
  sessions: SavedSession[],
  newStepId: () => string,
  home = os.homedir()
): DecodedFlowShare | null {
  const trimmed = (text ?? "").trim();
  if (!trimmed.startsWith(FLOW_SHARE_PREFIX)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed.slice(FLOW_SHARE_PREFIX.length));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const f = raw as Partial<SharedFlow>;
  if (!Array.isArray(f.steps)) return null;
  const name =
    typeof f.name === "string" && f.name.trim() ? f.name.trim() : "Untitled flow";

  const { steps, missingSessions } = parseSharedSteps(f.steps, sessions, newStepId, home);
  if (!steps.length) return null;
  return { name, steps, missingSessions };
}
