import type { BoardCard, ClaudeCard } from "./board-types.js";
import { t } from "./i18n.js";
import {
  SUBAGENT_HARD_LIMIT,
  activeSubagentCount,
  subagentLimitState,
  buildSubagentBrief,
  buildSubagentTitle,
  formatSubagentReturnMessage,
} from "../shared/subagent-core.js";

export type SubagentMetaPatch = Partial<
  Pick<
    ClaudeCard,
    | "agent"
    | "agentModel"
    | "sourceCardId"
    | "parentCardId"
    | "childCardIds"
    | "subagentRole"
    | "subagentRoleLabel"
    | "subagentTask"
    | "subagentReadOnly"
    | "subagentReturnedAt"
    | "subagentWorktree"
    | "subagentBranch"
  >
>;

export type SubagentFlowDeps = {
  findCard: (id: string) => BoardCard | undefined;
  childrenOf: (parentId: string) => ClaudeCard[];
  openClaude: (input: {
    cwd: string;
    title: string;
    initialPrompt?: string;
    /** Sub-agent brief the card is told to read with its first request. */
    subagentBrief?: string;
    readDirs?: string[];
    layout?: Partial<Pick<ClaudeCard, "x" | "y" | "w" | "h" | "minimized" | "z">>;
    meta?: SubagentMetaPatch;
  }) => Promise<ClaudeCard | null>;
  linkSubagent: (childId: string, parentId: string, opts?: { spawn?: boolean }) => void;
  freeSpotBeside: (parentId: string, w: number, h: number) => { x: number; y: number } | null;
  parentContext: (parentId: string) => Promise<{ ok: true; brief: string } | { error: string }>;
  saveBrief: (
    parentId: string,
    brief: string
  ) => Promise<{ ok: true; path: string; dir: string } | { error: string }>;
  updateClaude: (cardId: string, patch: SubagentMetaPatch) => void;
  setMinimized: (cardId: string, minimized: boolean) => void;
  deliver: (cardId: string, text: string) => Promise<{ ok: true } | { error: string }>;
  childSummary: (
    childId: string
  ) => Promise<{ ok: true; summary: string; diffStat: string } | { error: string }>;
  pulseHandoff: (fromId: string, toId: string) => void;
  showToast: (message: string, kind?: "info" | "ok" | "error", opts?: { detail?: string; ms?: number }) => void;
};

export async function spawnSubagent(
  deps: SubagentFlowDeps,
  parentId: string
): Promise<{ ok: true; cardId: string } | { error: string }> {
  const parent = deps.findCard(parentId);
  if (!parent || parent.kind !== "claude") return { error: "parent_missing" };
  const ctx = await deps.parentContext(parentId);

  const brief = buildSubagentBrief({
    parentTitle: parent.title,
    parentCwd: parent.cwd,
    parentSummary: "ok" in ctx ? ctx.brief : "",
  });
  const saved = await deps.saveBrief(parentId, brief);
  if ("error" in saved) return { error: saved.error };

  const spot = deps.freeSpotBeside(parentId, parent.w, parent.h) ?? {
    x: parent.x + parent.w + 120,
    y: parent.y,
  };
  const meta: SubagentMetaPatch = { parentCardId: parentId };
  const child = await deps.openClaude({
    cwd: parent.cwd,
    title: buildSubagentTitle(parent.title, t("subagent.titleWord")),
    subagentBrief: saved.path,
    readDirs: [saved.dir],
    layout: { x: spot.x, y: spot.y },
    meta,
  });
  if (!child) return { error: "open_failed" };
  deps.updateClaude(child.id, meta);
  deps.linkSubagent(child.id, parentId, { spawn: true });
  return { ok: true, cardId: child.id };
}

/** Parents whose sub card is still opening, so a double click opens one. */
const spawning = new Set<string>();

/** "+ 서브" button: the sub card opens right away, ready to be typed into. */
export async function openSubagentSpawner(
  deps: SubagentFlowDeps,
  parentId: string
): Promise<void> {
  if (spawning.has(parentId)) return;
  const active = activeSubagentCount(deps.childrenOf(parentId));
  if (subagentLimitState(active).level === "blocked") {
    deps.showToast(t("subagent.limitBlocked", { n: String(SUBAGENT_HARD_LIMIT) }), "info");
    return;
  }
  spawning.add(parentId);
  try {
    const result = await spawnSubagent(deps, parentId);
    // "open_failed" already showed its own toast.
    if ("error" in result && result.error !== "open_failed") {
      deps.showToast(t("subagent.spawnFailed"), "error", { detail: result.error });
    }
  } finally {
    spawning.delete(parentId);
  }
}

/** Child card: "결과 부모로 보내기" → summary + optional git diff --stat into the parent prompt. */
export async function returnSubagentToParent(
  deps: SubagentFlowDeps,
  childId: string
): Promise<{ ok: true } | { error: string }> {
  const child = deps.findCard(childId);
  if (!child || child.kind !== "claude" || !child.parentCardId) {
    return { error: "not_subagent" };
  }
  const parent = deps.findCard(child.parentCardId);
  if (!parent || parent.kind !== "claude") {
    deps.showToast(t("subagent.returnFailed"), "error", { detail: "parent_missing" });
    return { error: "parent_missing" };
  }
  const res = await deps.childSummary(childId);
  if ("error" in res) {
    deps.showToast(
      res.error === "empty" ? t("subagent.returnEmpty") : t("subagent.returnFailed"),
      res.error === "empty" ? "info" : "error",
      { detail: res.error }
    );
    return { error: res.error };
  }
  const roleLabel =
    child.subagentRoleLabel ||
    (child.subagentRole ? t(`subagent.role.${child.subagentRole}`) : undefined);
  const text = formatSubagentReturnMessage({
    roleLabel,
    title: child.title,
    summary: res.summary,
    diffStat: res.diffStat,
    worktreePath: child.subagentWorktree,
  });
  const delivered = await deps.deliver(parent.id, text);
  if ("error" in delivered) {
    deps.showToast(t("subagent.returnFailed"), "error", { detail: delivered.error });
    return delivered;
  }
  deps.updateClaude(childId, { subagentReturnedAt: Date.now() });
  deps.setMinimized(childId, true);
  deps.pulseHandoff(childId, parent.id);
  deps.showToast(t("subagent.returnSent"), "ok");
  return { ok: true };
}
