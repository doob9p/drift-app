import { describe, expect, it } from "vitest";
import { buildAgentPrompt, normalizeInterval, normalizeRelayUrl } from "../electron/agent-relay-prompt";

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
