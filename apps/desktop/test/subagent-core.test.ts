import { describe, expect, it } from "vitest";
import {
  activeSubagentCount,
  buildSubagentBrief,
  buildSubagentInitialPrompt,
  buildSubagentTitle,
  formatSubagentReturnMessage,
  presetForRole,
  subagentLimitState,
  subagentWorktreeBranch,
  SUBAGENT_HARD_LIMIT,
  SUBAGENT_ROLE_PRESETS,
  SUBAGENT_SOFT_LIMIT,
} from "../src/shared/subagent-core";

describe("subagent-core", () => {
  it("keeps the role presets that older cards are labelled with", () => {
    expect(SUBAGENT_ROLE_PRESETS.map((p) => p.id)).toEqual([
      "implement",
      "review",
      "test",
      "research",
    ]);
    for (const p of SUBAGENT_ROLE_PRESETS) {
      expect(presetForRole(p.id)?.label).toBe(p.label);
    }
    expect(presetForRole("custom")).toBeUndefined();
  });

  const base = { instruction: "auth.ts 변경을 봐 줘", allowEdits: true, parentTitle: "결제 리팩터링", parentCwd: "/repo" };

  it("builds a markdown brief with instruction, parent summary and worktree info", () => {
    const brief = buildSubagentBrief({
      ...base,
      parentSummary: "[사용자]\n결제 모듈을 정리 중",
      worktreeBranch: "drift/sub/custom-1223-091530-ab12",
      worktreePath: "/repo.worktrees/x",
    });
    expect(brief).toContain("- 부모 카드: 결제 리팩터링");
    expect(brief).toContain("## 지시\nauth.ts 변경을 봐 줘");
    expect(brief).toContain("## 부모 세션 요약\n[사용자]\n결제 모듈을 정리 중");
    expect(brief).toContain("작업 브랜치: drift/sub/custom-1223-091530-ab12");
    expect(brief).toContain("작업 폴더(worktree): /repo.worktrees/x");
    expect(brief).not.toContain("고치지 말아 줘");
  });

  it("forbids edits when they are not allowed", () => {
    expect(buildSubagentBrief({ ...base, allowEdits: false })).toContain("고치지 말아 줘");
  });

  it("carries on from the parent without an instruction, and omits a missing summary", () => {
    expect(buildSubagentBrief({ ...base, instruction: " ", parentSummary: "S" })).toContain(
      "하던 일을 이어서 진행해 줘"
    );
    expect(buildSubagentBrief(base)).not.toContain("## 부모 세션 요약");
  });

  it("builds a single-line initial prompt and titles from the instruction", () => {
    const prompt = buildSubagentInitialPrompt("/tmp/brief.md");
    expect(prompt).toContain("/tmp/brief.md");
    expect(prompt).not.toMatch(/[\r\n]/);
    expect(buildSubagentTitle("버튼 색 바꾸기\n자세히", "P")).toBe("[서브] 버튼 색 바꾸기");
    expect(buildSubagentTitle(" ", "P")).toBe("[서브] P");
    expect(buildSubagentTitle("아주 긴 지시".repeat(20), "P").length).toBeLessThanOrEqual(60);
  });

  it("warns from the soft limit and blocks at the hard limit", () => {
    expect(subagentLimitState(0).level).toBe("ok");
    expect(subagentLimitState(SUBAGENT_SOFT_LIMIT - 1).level).toBe("ok");
    expect(subagentLimitState(SUBAGENT_SOFT_LIMIT).level).toBe("warn");
    expect(subagentLimitState(SUBAGENT_HARD_LIMIT).level).toBe("blocked");
    expect(subagentLimitState(99).level).toBe("blocked");
  });

  it("counts active children only", () => {
    expect(
      activeSubagentCount([
        { agentStatus: "running" },
        { agentStatus: "waiting" },
        { agentStatus: "done" },
        { agentStatus: "error" },
        { agentStatus: "running", subagentReturnedAt: 1 },
        { agentStatus: "idle" },
      ])
    ).toBe(3);
  });

  it("makes deterministic, git-safe worktree branch names", () => {
    const at = new Date(2026, 11, 23, 9, 15, 30).getTime();
    expect(subagentWorktreeBranch("implement", at, "AB12")).toBe(
      "drift/sub/implement-1223-091530-ab12"
    );
    expect(subagentWorktreeBranch("custom", at)).toBe("drift/sub/custom-1223-091530");
    expect(subagentWorktreeBranch("review", at, "!!")).toMatch(/^drift\/sub\/review-[0-9-]+$/);
  });

  it("formats the child result sent back to the parent", () => {
    const msg = formatSubagentReturnMessage({
      roleLabel: "구현",
      title: "[서브·구현] 결제 리팩터링",
      summary: "[Claude]\n버그를 고쳤어요.",
      diffStat: " src/a.ts | 4 ++--",
      worktreePath: "/repo.worktrees/x",
    });
    expect(msg).toContain("## 서브 결과 · 구현");
    expect(msg).toContain("버그를 고쳤어요.");
    expect(msg).toContain("### git diff --stat");
    expect(msg).toContain("src/a.ts | 4 ++--");
    expect(msg).toContain("작업 폴더: /repo.worktrees/x");
    expect(msg).toContain("다음 작업을 이어가 줘");
    const empty = formatSubagentReturnMessage({
      title: "t",
      summary: "   ",
    });
    expect(empty).toContain("## 서브 결과\n");
    expect(empty).toContain("요약을 가져오지 못했습니다");
    expect(empty).not.toContain("git diff --stat");
  });
});
