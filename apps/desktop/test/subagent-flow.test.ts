import { describe, expect, it, vi } from "vitest";
import { spawnSubagent, type SubagentFlowDeps } from "../src/renderer/subagent-flow";

function fakeDeps(context: { ok: true; brief: string } | { error: string }) {
  const parent = { id: "p", kind: "claude", title: "부모", cwd: "/repo", x: 0, y: 0, w: 700, h: 600 };
  const saveBrief = vi.fn(async (_id: string, _brief: string) => ({ ok: true as const, path: "/h/b.md", dir: "/h" }));
  const openClaude = vi.fn(async (_input: Parameters<SubagentFlowDeps["openClaude"]>[0]) => ({ id: "c" }));
  const deps = {
    findCard: () => parent,
    childrenOf: () => [],
    parentContext: async () => context,
    saveBrief,
    openClaude,
    freeSpotBeside: () => null,
    updateClaude: vi.fn(),
    linkSubagent: vi.fn(),
  } as unknown as SubagentFlowDeps;
  return { deps, saveBrief, openClaude };
}

describe("spawnSubagent", () => {
  it("opens an empty card that gets the parent context without a first message", async () => {
    const { deps, saveBrief, openClaude } = fakeDeps({ ok: true, brief: "결제 모듈 정리 중" });
    expect(await spawnSubagent(deps, "p")).toEqual({ ok: true, cardId: "c" });
    expect(saveBrief.mock.calls[0]![1]).toContain("결제 모듈 정리 중");
    const input = openClaude.mock.calls[0]![0];
    expect(input.initialPrompt).toBeUndefined();
    expect(input.subagentBrief).toBe("/h/b.md");
    expect(input.readDirs).toEqual(["/h"]);
  });

  it("opens even when the parent has no conversation yet", async () => {
    const { deps } = fakeDeps({ error: "no_transcript" });
    expect(await spawnSubagent(deps, "p")).toEqual({ ok: true, cardId: "c" });
  });
});
