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
  it("ships the four role presets with default instructions", () => {
    expect(SUBAGENT_ROLE_PRESETS.map((p) => p.id)).toEqual([
      "implement",
      "review",
      "test",
      "research",
    ]);
    for (const p of SUBAGENT_ROLE_PRESETS) {
      expect(p.defaultInstruction.length).toBeGreaterThan(10);
      expect(presetForRole(p.id)?.label).toBe(p.label);
    }
    expect(presetForRole("custom")).toBeUndefined();
  });

  it("builds a markdown brief with instruction, parent summary and worktree info", () => {
    const brief = buildSubagentBrief({
      roleId: "review",
      roleLabel: "리뷰",
      instruction: "auth.ts 변경을 리뷰해 줘",
      parentTitle: "결제 리팩터링",
      parentCwd: "/repo",
      includeParentSummary: true,
      parentSummary: "[사용자]\n결제 모듈을 정리 중",
      worktreeBranch: "drift/sub/review-1223-091530-ab12",
      worktreePath: "/repo.worktrees/x",
    });
    expect(brief).toContain("# 서브 에이전트 · 리뷰");
    expect(brief).toContain("- 부모 카드: 결제 리팩터링");
    expect(brief).toContain("## 역할별 지침");
    expect(brief).toContain("코드는 수정하지 말아 줘");
    expect(brief).toContain("## 지시\nauth.ts 변경을 리뷰해 줘");
    expect(brief).toContain("## 부모 세션 요약");
    expect(brief).toContain("결제 모듈을 정리 중");
    expect(brief).toContain("작업 브랜치: drift/sub/review-1223-091530-ab12");
    expect(brief).toContain("작업 폴더(worktree): /repo.worktrees/x");
  });

  it("omits the parent summary when the option is off and notes a missing summary", () => {
    const base = {
      roleId: "implement" as const,
      roleLabel: "구현",
      instruction: "고쳐 줘",
      parentTitle: "P",
      parentCwd: "/repo",
    };
    expect(
      buildSubagentBrief({ ...base, includeParentSummary: false, parentSummary: "SECRET" })
    ).not.toContain("SECRET");
    const missing = buildSubagentBrief({ ...base, includeParentSummary: true });
    expect(missing).toContain("## 부모 세션 요약");
    expect(missing).toContain("아직 요약할 부모 대화가 없습니다");
  });

  it("builds a single-line initial prompt and truncates titles", () => {
    const prompt = buildSubagentInitialPrompt({
      roleLabel: "테스트",
      briefPath: "/tmp/brief.md",
    });
    expect(prompt).toContain("테스트");
    expect(prompt).toContain("/tmp/brief.md");
    expect(prompt).not.toMatch(/[\r\n]/);
    const title = buildSubagentTitle("구현", "아주 긴 제목".repeat(20));
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title.startsWith("[서브·구현]")).toBe(true);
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
      roleLabel: "리뷰",
      title: "t",
      summary: "   ",
    });
    expect(empty).toContain("요약을 가져오지 못했습니다");
    expect(empty).not.toContain("git diff --stat");
  });
});
