import { describe, expect, it } from "vitest";
import { connectOutcome, introHtml, REQUEST_TEXT, sampleListHtml, SAMPLE_BRIEF, TEAM_NOTE } from "../src/renderer/inbox-guide";

describe("connectOutcome", () => {
  it("moves on once connected, and when hidden (which never goes online)", () => {
    expect(connectOutcome("online", null)).toEqual({ kind: "ok" });
    expect(connectOutcome("hidden", null)).toEqual({ kind: "ok" });
  });
  it("waits while connecting", () => {
    expect(connectOutcome("connecting", null)).toEqual({ kind: "wait" });
  });
  it("tells a wrong token apart from an unreachable server", () => {
    const token = connectOutcome("error", "토큰이 맞지 않습니다");
    const net = connectOutcome("error", "websocket error");
    expect(token).toMatchObject({ kind: "error", message: expect.stringContaining("토큰") });
    expect(net).toMatchObject({ kind: "error", message: expect.stringContaining("VPN") });
    expect(connectOutcome("offline", null).kind).toBe("error");
  });
});

describe("guide content", () => {
  it("explains the inbox and offers to connect", () => {
    const html = introHtml();
    expect(html).toContain("data-ibg-start");
    expect(html).toContain("주소와 토큰");
  });
  it("marks every sample as a sample and makes none clickable", () => {
    const html = sampleListHtml();
    expect(html.match(/예시<\/em>/g)).toHaveLength(3);
    expect(html).not.toContain("<button");
  });
  it("gives texts that can be sent as they are", () => {
    expect(REQUEST_TEXT).toContain("토큰");
    expect(SAMPLE_BRIEF.startsWith("# ")).toBe(true);
    expect(TEAM_NOTE).not.toMatch(/https?:\/\//);
  });
});
