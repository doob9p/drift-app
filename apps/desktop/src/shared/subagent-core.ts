/**
 * Pure helpers for "+ 서브" sub-agent cards (no DOM / no Node).
 * Shared by the board UI, the main process and unit tests.
 */

export type SubagentRoleId = "implement" | "review" | "test" | "research" | "custom";

export type SubagentRolePreset = {
  id: Exclude<SubagentRoleId, "custom">;
  /** Korean label used when the UI has no i18n table at hand (prompts, logs). */
  label: string;
  labelKey: string;
};

/** Roles of cards made before the sheet dropped its role picker (badge labels). */
export const SUBAGENT_ROLE_PRESETS: SubagentRolePreset[] = [
  {
    id: "implement",
    label: "구현",
    labelKey: "subagent.role.implement",
  },
  {
    id: "review",
    label: "리뷰",
    labelKey: "subagent.role.review",
  },
  {
    id: "test",
    label: "테스트",
    labelKey: "subagent.role.test",
  },
  {
    id: "research",
    label: "리서치",
    labelKey: "subagent.role.research",
  },
];

/** Warn from this many active children (before creating the next one). */
export const SUBAGENT_SOFT_LIMIT = 3;
/** Hard cap on concurrently active sub-agents per parent. */
export const SUBAGENT_HARD_LIMIT = 6;

export type SubagentLimitLevel = "ok" | "warn" | "blocked";

export function presetForRole(roleId: string): SubagentRolePreset | undefined {
  return SUBAGENT_ROLE_PRESETS.find((p) => p.id === roleId);
}

export function subagentLimitState(activeCount: number): {
  level: SubagentLimitLevel;
  activeCount: number;
} {
  const n = Math.max(0, Math.floor(activeCount));
  if (n >= SUBAGENT_HARD_LIMIT) return { level: "blocked", activeCount: n };
  if (n >= SUBAGENT_SOFT_LIMIT) return { level: "warn", activeCount: n };
  return { level: "ok", activeCount: n };
}

/** Active = spawned and not finished/returned. */
export function activeSubagentCount(
  children: Array<{ agentStatus?: string; subagentReturnedAt?: number }>
): number {
  return children.filter(
    (c) =>
      !c.subagentReturnedAt &&
      c.agentStatus !== "done" &&
      c.agentStatus !== "error"
  ).length;
}

/** `[서브] <first line of the instruction>`, or the parent's title without one. */
export function buildSubagentTitle(
  instruction: string,
  parentTitle: string,
  word = "서브"
): string {
  const task = instruction.trim().split(/[\r\n]/)[0].trim();
  return `[${word}] ${task || parentTitle.trim() || "Claude"}`.slice(0, 60);
}

export type SubagentBriefInput = {
  /** Empty = carry on from the parent conversation. */
  instruction: string;
  allowEdits: boolean;
  parentTitle: string;
  parentCwd: string;
  parentSummary?: string;
  worktreeBranch?: string;
  worktreePath?: string;
};

/**
 * Multi-line brief saved as a markdown file; the new Claude card reads it.
 * Like the handoff sheet, nothing is invented — the parent summary is a
 * zero-token tail of the parent transcript attached by the caller.
 */
export function buildSubagentBrief(input: SubagentBriefInput): string {
  const lines: string[] = [
    "# 서브 에이전트",
    "",
    `- 부모 카드: ${input.parentTitle.trim() || "Claude"}`,
    `- 부모 폴더: ${input.parentCwd.trim()}`,
  ];
  if (input.worktreeBranch) lines.push(`- 작업 브랜치: ${input.worktreeBranch}`);
  if (input.worktreePath) lines.push(`- 작업 폴더(worktree): ${input.worktreePath}`);
  lines.push(
    "",
    "## 지시",
    input.instruction.trim() ||
      "아래 부모 세션 요약을 읽고, 하던 일을 이어서 진행해 줘.",
    "",
    "## 규칙",
    input.allowEdits
      ? "지시한 일만 하고, 파일을 고칠 때는 필요한 만큼만 고쳐 줘."
      : "지시한 일만 하고, 파일은 만들거나 고치지 말아 줘. 터미널 명령으로도 바꾸지 말아 줘."
  );
  const summary = input.parentSummary?.trim();
  if (summary) lines.push("", "## 부모 세션 요약", summary);
  lines.push(
    "",
    "## 반환",
    "작업이 끝나면 핵심 결과(무엇을 했는지, 남은 위험이나 후속 작업)를 짧게 요약해 줘. 사용자가 Drift의 '결과 부모로 보내기'로 부모 세션에 전달할 수 있어."
  );
  return lines.join("\n") + "\n";
}

/** Single-line positional prompt for `claude ... -- <prompt>` (newlines are flattened there). */
export function buildSubagentInitialPrompt(briefPath: string): string {
  return `서브 에이전트로 일해 줘. 지시서 파일을 읽고 그대로 수행해: ${briefPath}`;
}

/** Local branch name for a sub-agent worktree, e.g. drift/sub/review-1223-091530-ab12 */
export function subagentWorktreeBranch(
  roleId: SubagentRoleId,
  now: number = Date.now(),
  salt = ""
): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const safeSalt = salt
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 4);
  const role = presetForRole(roleId)?.id ?? "custom";
  return `drift/sub/${role}-${stamp}${safeSalt ? `-${safeSalt}` : ""}`;
}

export type SubagentReturnInput = {
  /** Only cards made with a role have one. */
  roleLabel?: string;
  title: string;
  summary: string;
  diffStat?: string;
  worktreePath?: string;
};

/** Concise result message delivered into the parent Claude card's prompt. */
export function formatSubagentReturnMessage(input: SubagentReturnInput): string {
  const role = input.roleLabel?.trim();
  const lines: string[] = [
    role ? `## 서브 결과 · ${role}` : "## 서브 결과",
    `카드: ${input.title.trim() || "(제목 없음)"}`,
  ];
  if (input.worktreePath?.trim()) lines.push(`작업 폴더: ${input.worktreePath.trim()}`);
  lines.push("");
  const summary = input.summary.trim();
  lines.push(summary || "(자식 세션의 요약을 가져오지 못했습니다.)");
  const diff = input.diffStat?.trim();
  if (diff) {
    lines.push("", "### git diff --stat", "```", diff, "```");
  }
  lines.push("", "이 결과를 참고해 다음 작업을 이어가 줘.");
  return lines.join("\n");
}
