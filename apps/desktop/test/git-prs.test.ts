import { describe, expect, it, vi } from "vitest";

vi.mock("@drift/host-local", () => ({ localShellEnv: () => ({}) }));
const { ciState, prsByBranch } = await import("../electron/git-prs");

describe("ciState", () => {
  it("is none without checks", () => {
    expect(ciState([])).toBe("none");
    expect(ciState(null)).toBe("none");
  });
  it("passes when every check succeeded or was skipped", () => {
    expect(ciState([{ status: "COMPLETED", conclusion: "SUCCESS" }, { status: "COMPLETED", conclusion: "SKIPPED" }, { state: "SUCCESS" }])).toBe("pass");
  });
  it("fails on any failure, even with others running", () => {
    expect(ciState([{ status: "IN_PROGRESS" }, { status: "COMPLETED", conclusion: "FAILURE" }])).toBe("fail");
    expect(ciState([{ state: "ERROR" }])).toBe("fail");
  });
  it("is pending while a check runs", () => {
    expect(ciState([{ status: "COMPLETED", conclusion: "SUCCESS" }, { status: "QUEUED" }])).toBe("pending");
    expect(ciState([{ state: "PENDING" }])).toBe("pending");
  });
});

describe("prsByBranch", () => {
  const pr = (o: Partial<Parameters<typeof prsByBranch>[0][number]>) => ({
    number: 1,
    url: "u",
    title: "t",
    state: "OPEN",
    isDraft: false,
    headRefName: "b",
    reviewDecision: "",
    statusCheckRollup: [],
    updatedAt: "2026-12-01T00:00:00Z",
    ...o,
  });
  it("prefers an open PR, then the newest", () => {
    const map = prsByBranch([
      pr({ number: 1, state: "MERGED", updatedAt: "2026-12-05T00:00:00Z" }),
      pr({ number: 2, state: "OPEN", updatedAt: "2026-12-01T00:00:00Z" }),
      pr({ number: 3, headRefName: "x", state: "CLOSED", updatedAt: "2026-12-01T00:00:00Z" }),
      pr({ number: 4, headRefName: "x", state: "CLOSED", updatedAt: "2026-12-03T00:00:00Z" }),
    ]);
    expect(map.b.number).toBe(2);
    expect(map.b.state).toBe("open");
    expect(map.x.number).toBe(4);
  });
  it("only reports CI for open PRs", () => {
    const map = prsByBranch([pr({ state: "MERGED", statusCheckRollup: [{ status: "COMPLETED", conclusion: "FAILURE" }] })]);
    expect(map.b.ci).toBe("none");
  });
});
