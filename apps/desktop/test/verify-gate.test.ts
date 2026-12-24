import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ClaudeCard, ClaudeVerifyInfo } from "../src/renderer/board-types";
import type { VerifyRunResult } from "../src/shared/verify-core";

vi.mock("../src/renderer/i18n.js", () => ({ t: (k: string) => k }));
vi.mock("../src/renderer/verify-modal.js", () => ({ openVerifyModal: vi.fn() }));
const { createVerifyGate } = await import("../src/renderer/verify-gate");

const result = (over: Partial<VerifyRunResult> = {}, exitCode: number | null = 1): VerifyRunResult => ({
  status: "failed",
  at: 1,
  trigger: "auto",
  cwd: "/p",
  commands: [{ command: "npm test", exitCode, durationMs: 1, output: "" }],
  changedFiles: ["a.ts"],
  summary: "test ✗",
  errorSummary: "boom",
  logTail: "",
  ...over,
});

describe("automatic fixes", () => {
  let card: ClaudeCard;
  let next: VerifyRunResult;
  let autoRetry: boolean;
  const deliver = vi.fn(async () => ({ ok: true as const }));
  const focus = vi.fn();
  let gate: ReturnType<typeof createVerifyGate>;

  /** One Claude turn that ends with `next` as the check's result. */
  async function turn(): Promise<void> {
    card.agentStatus = "running";
    gate.turnStarted("c");
    card.agentStatus = "done";
    gate.afterClaudeDone("c");
    await vi.waitFor(() => expect(card.verify?.status).not.toBe("verifying"));
    await new Promise((r) => setTimeout(r, 0));
  }

  beforeEach(() => {
    vi.clearAllMocks();
    card = { kind: "claude", id: "c", tabId: "t", title: "", cwd: "/p" } as ClaudeCard;
    next = result();
    autoRetry = true;
    gate = createVerifyGate({
      findCard: () => card,
      setVerify: (_id, info: ClaudeVerifyInfo | null) => void (card.verify = info ?? undefined),
      getVerifyConfig: async () => ({ autoRun: true, autoRetry }) as never,
      setVerifyConfig: vi.fn(),
      runVerify: async () => next,
      deliverToCard: deliver,
      focusClaudeTab: focus,
      showToast: vi.fn(),
    });
  });

  it("sends the error back without taking focus", async () => {
    await turn();
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0]).toEqual(["c", expect.stringContaining("boom")]);
    expect(focus).not.toHaveBeenCalled();
  });

  it("stops after two fixes, and starts over with the user's next request", async () => {
    for (const e of ["one", "two", "three"]) {
      next = result({ errorSummary: e });
      await turn();
    }
    expect(deliver).toHaveBeenCalledTimes(2);
    await turn();
    expect(deliver).toHaveBeenCalledTimes(3);
  });

  it("leaves a card that may not edit files alone", async () => {
    card.subagentReadOnly = true;
    await turn();
    expect(card.verify).toBeUndefined();
    expect(deliver).not.toHaveBeenCalled();
  });

  it("stops when the same error comes back", async () => {
    await turn();
    await turn();
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a timeout", () => void (next = result({}, null))],
    ["a missing command", () => void (next = result({}, 127))],
    ["a passing check", () => void (next = result({ status: "passed" }, 0))],
    ["the setting turned off", () => void (autoRetry = false)],
  ])("does not send for %s", async (_name, arrange) => {
    arrange();
    await turn();
    expect(deliver).not.toHaveBeenCalled();
  });

  it("leaves a draft alone", async () => {
    card.agentStatus = "running";
    gate.turnStarted("c");
    gate.noteInput("c", "한");
    card.agentStatus = "done";
    gate.afterClaudeDone("c");
    await new Promise((r) => setTimeout(r, 5));
    expect(card.verify?.status).toBe("failed");
    expect(deliver).not.toHaveBeenCalled();
  });

  it("does not count dialog keys, arrows or a sent message as a draft", async () => {
    card.agentStatus = "waiting";
    gate.noteInput("c", "1");
    card.agentStatus = "running";
    gate.noteInput("c", "\x1b[A");
    gate.noteInput("c", "x");
    gate.noteInput("c", "\r");
    card.agentStatus = "done";
    gate.afterClaudeDone("c");
    await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(1));
  });

  it("does not interrupt a turn the user started during the check", async () => {
    gate.afterClaudeDone("c");
    card.agentStatus = "running";
    await new Promise((r) => setTimeout(r, 5));
    expect(deliver).not.toHaveBeenCalled();
  });

  it("keeps showing the failure when a turn changes no code", async () => {
    await turn();
    next = result({ status: "skipped", reason: "no_code_changes", commands: [] });
    await turn();
    expect(card.verify?.status).toBe("failed");
  });
});
