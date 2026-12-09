import { describe, expect, it } from "vitest";
import {
  buildAgentPrompt,
  buildLeadPrompt,
  formatLeadEvents,
  normalizeInterval,
  normalizeRelayUrl,
  normalizeRole,
  resolveAgent,
} from "../electron/agent-relay-prompt";

describe("normalizeRelayUrl", () => {
  it("accepts https and trims trailing slashes", () => {
    expect(normalizeRelayUrl(" https://a.b.workers.dev/ ")).toBe("https://a.b.workers.dev");
  });
  it("rejects plain http except localhost", () => {
    expect(normalizeRelayUrl("http://a.b.workers.dev")).toBe("");
    expect(normalizeRelayUrl("http://localhost:8799")).toBe("http://localhost:8799");
  });
  it("rejects junk, credentials and queries", () => {
    expect(normalizeRelayUrl("nope")).toBe("");
    expect(normalizeRelayUrl("https://u:p@a.dev")).toBe("");
    expect(normalizeRelayUrl("https://a.dev/?x=1")).toBe("");
  });
});

describe("buildAgentPrompt", () => {
  const base = "https://r.example.workers.dev";
  it("uses one schedule for 5+ minutes", () => {
    const p = buildAgentPrompt(base, "tok", 5, "Vooy");
    expect(p).toContain("드리프트(Drift) 업무함(Vooy)");
    expect(p).toContain("5분마다 https://r.example.workers.dev/p/tok/ping");
    expect(p).toContain("https://r.example.workers.dev/p/tok 페이지");
    expect(p).not.toContain("예약 2");
  });
  it("staggers three schedules for 2 minutes", () => {
    const p = buildAgentPrompt(base, "tok", 2);
    expect(p).toContain("예약 1 (매시 0/5/10..55분)");
    expect(p).toContain("예약 2 (매시 2/7/12..57분)");
    expect(p).toContain("예약 3 (매시 4/9/14..59분)");
  });
  it("falls back to 5 for unknown intervals", () => {
    expect(normalizeInterval(3)).toBe(5);
    expect(normalizeInterval(10)).toBe(10);
  });
});

describe("team coordinator helpers", () => {
  const agents = [
    { id: "a1", name: "피클" },
    { id: "a2", name: "Key Ring" },
  ];

  it("resolves agents by id or name, ignoring case and spaces", () => {
    expect(resolveAgent(agents, "a2")?.name).toBe("Key Ring");
    expect(resolveAgent(agents, "keyring")?.id).toBe("a2");
    expect(resolveAgent(agents, " 피클 ")?.id).toBe("a1");
    expect(resolveAgent(agents, "cue")).toBeNull();
    expect(resolveAgent(agents, "")).toBeNull();
  });

  it("formats results, questions, owner messages and open jobs", () => {
    const name = (id: string) => (id === "a1" ? "피클" : id);
    const out = formatLeadEvents(
      [
        { author: "a1", kind: "text", text: "리뷰 30개 수집", jobId: "j1" },
        { author: "a1", kind: "question", text: "기간은?", jobId: "j2" },
        { author: "me", kind: "text", text: "이번 주만", jobId: null },
        { author: "lead", kind: "text", text: "요약해 줘", jobId: null, targets: ["a1"] },
      ],
      [
        { id: "j1", agentId: "a1", status: "done" },
        { id: "j2", agentId: "a1", status: "needs_confirm" },
      ],
      name
    );
    expect(out).toContain("## 피클 결과 (job j1)\n리뷰 30개 수집");
    expect(out).toContain("## 피클 질문 (job j2)");
    expect(out).toContain("## 주인 (메시지)\n이번 주만");
    expect(out).toContain("## 조율자(나) 요청 → 피클");
    expect(out).toContain("- 피클: needs_confirm (job j2)");
    expect(out).not.toContain("job j1)\n- ");
    expect(formatLeadEvents([], [], name)).toContain("새 소식 없음");
  });

  it("builds a coordinator prompt that keeps approvals with the owner", () => {
    const p = buildLeadPrompt("room1", "경쟁앱 리뷰 정리", [{ name: "피클" }, { name: "Cue" }]);
    expect(p).toContain("방 ID: room1");
    expect(p).toContain("경쟁앱 리뷰 정리");
    expect(p).toContain("피클, Cue");
    expect(p).toContain("material");
    expect(p).toMatch(/승인은 절대 대신하지 말고/);
  });

  it("lists each agent's role in the coordinator prompt", () => {
    const p = buildLeadPrompt("room1", "할 일", [{ name: "피클", role: "웹 검색·요약" }, { name: "Cue", role: "" }]);
    expect(p).toContain("피클(웹 검색·요약), Cue");
  });

  it("normalizes roles", () => {
    expect(normalizeRole("  웹 검색\n 요약  ")).toBe("웹 검색 요약");
    expect(normalizeRole(42)).toBe("");
    expect(normalizeRole("x".repeat(500))).toHaveLength(200);
  });
});
