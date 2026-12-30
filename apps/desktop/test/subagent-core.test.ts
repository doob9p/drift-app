import { describe, expect, it } from "vitest";
import {
  activeSubagentCount,
  buildSubagentBrief,
  buildSubagentSystemPrompt,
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

  const base = { parentTitle: "결제 리팩터링", parentCwd: "/repo" };

  it("builds a markdown brief with the parent summary as background only", () => {
    const brief = buildSubagentBrief({ ...base, parentSummary: "[사용자]\n결제 모듈을 정리 중" });
    expect(brief).toContain("- 부모 카드: 결제 리팩터링");
    expect(brief).toContain("## 부모 세션 요약\n[사용자]\n결제 모듈을 정리 중");
    expect(brief).toContain("알아서 이어 하지 말고");
    expect(buildSubagentBrief(base)).not.toContain("## 부모 세션 요약");
  });

  it("builds a single-line system prompt and a title from the parent", () => {
    const prompt = buildSubagentSystemPrompt("/tmp/brief.md");
    expect(prompt).toContain("/tmp/brief.md");
    expect(prompt).not.toMatch(/[\r\n]/);
    expect(buildSubagentTitle("결제")).toBe("[서브] 결제");
    expect(buildSubagentTitle(" ")).toBe("[서브] Claude");
    expect(buildSubagentTitle("아주 긴 제목".repeat(20)).length).toBeLessThanOrEqual(60);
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
