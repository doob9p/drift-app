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
  /** Default instruction written into the sheet's textarea when this role is picked. */
  defaultInstruction: string;
};

export const SUBAGENT_ROLE_PRESETS: SubagentRolePreset[] = [
  {
    id: "implement",
    label: "구현",
    labelKey: "subagent.role.implement",
    defaultInstruction:
      "이 폴더에서 요청한 변경을 직접 구현해 줘. 필요한 파일만 최소한으로 고치고, 끝나면 바꾼 파일과 핵심 변경을 짧게 요약해 줘.",
  },
  {
    id: "review",
    label: "리뷰",
    labelKey: "subagent.role.review",
    defaultInstruction:
      "현재 변경 사항과 관련 코드를 리뷰해 줘. 버그·회귀 위험·빠진 테스트를 우선순위대로 짚고, 가능한 한 파일:줄 근거를 붙여 줘. 코드는 수정하지 말아 줘.",
  },
  {
    id: "test",
    label: "테스트",
    labelKey: "subagent.role.test",
    defaultInstruction:
      "이 폴더의 테스트를 점검해 줘. 빠진 테스트는 추가하고, 실패하는 테스트가 있으면 원인을 확인해 최소 수정으로 통과시켜 줘. 실행한 명령과 결과를 요약해 줘.",
  },
  {
    id: "research",
    label: "리서치",
    labelKey: "subagent.role.research",
    defaultInstruction:
      "질문과 관련된 코드·설정을 조사해 근거(파일:줄)와 함께 정리해 줘. 코드는 수정하지 말아 줘.",
  },
];

export const CUSTOM_ROLE_LABEL = "직접 입력";
export const CUSTOM_ROLE_LABEL_KEY = "subagent.role.custom";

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

export function buildSubagentTitle(
  roleLabel: string,
  parentTitle: string,
  word = "서브"
): string {
  const base = parentTitle.trim() || "Claude";
  const role = roleLabel.trim() || "custom";
  return `[${word}·${role}] ${base}`.slice(0, 60);
}

export type SubagentBriefInput = {
  roleId: SubagentRoleId;
  roleLabel: string;
  instruction: string;
  parentTitle: string;
  parentCwd: string;
  includeParentSummary: boolean;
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
  const roleLabel = input.roleLabel.trim() || CUSTOM_ROLE_LABEL;
  const preset = presetForRole(input.roleId);
  const lines: string[] = [
    `# 서브 에이전트 · ${roleLabel}`,
    "",
    `- 부모 카드: ${input.parentTitle.trim() || "Claude"}`,
    `- 부모 폴더: ${input.parentCwd.trim()}`,
  ];
  if (input.worktreeBranch) lines.push(`- 작업 브랜치: ${input.worktreeBranch}`);
  if (input.worktreePath) lines.push(`- 작업 폴더(worktree): ${input.worktreePath}`);
  lines.push(
    "",
    "## 역할별 지침",
    preset?.defaultInstruction ?? "주어진 지시를 그대로 수행해 줘.",
    "",
    "## 지시",
    input.instruction.trim()
  );
  if (input.includeParentSummary) {
    lines.push(
      "",
      "## 부모 세션 요약",
      input.parentSummary?.trim() ||
        "(아직 요약할 부모 대화가 없습니다. 위 지시만으로 작업해 줘.)"
    );
  }
  lines.push(
    "",
    "## 반환",
    "작업이 끝나면 핵심 결과(무엇을 했는지, 남은 위험이나 후속 작업)를 짧게 요약해 줘. 사용자가 Drift의 '결과 부모로 보내기'로 부모 세션에 전달할 수 있어."
  );
  return lines.join("\n") + "\n";
}

/** Single-line positional prompt for `claude ... -- <prompt>` (newlines are flattened there). */
export function buildSubagentInitialPrompt(opts: {
  roleLabel: string;
  briefPath: string;
}): string {
  const role = opts.roleLabel.trim() || CUSTOM_ROLE_LABEL;
  return `서브 에이전트(${role})로 일해 줘. 지시서 파일을 읽고 그대로 수행해: ${opts.briefPath}`;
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
  roleLabel: string;
  title: string;
  summary: string;
  diffStat?: string;
  worktreePath?: string;
};

/** Concise result message delivered into the parent Claude card's prompt. */
export function formatSubagentReturnMessage(input: SubagentReturnInput): string {
  const role = input.roleLabel.trim() || CUSTOM_ROLE_LABEL;
  const lines: string[] = [
    `## 서브 결과 · ${role}`,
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
