import { describe, expect, it } from "vitest";
import { parseClaudeStatus, parseCodexStatus } from "../electron/account-status";

describe("parseClaudeStatus", () => {
  it("takes the account fields of a signed-in CLI", () => {
    const out = JSON.stringify({
      loggedIn: true,
      authMethod: "claude.ai",
      email: "a@example.com",
      subscriptionType: "max",
      orgName: "Example",
      orgId: "secret-id",
    });
    expect(parseClaudeStatus(out)).toEqual({
      installed: true,
      loggedIn: true,
      email: "a@example.com",
      plan: "max",
      org: "Example",
      method: "subscription",
    });
  });

  it("reads signed out", () => {
    expect(parseClaudeStatus('{"loggedIn":false,"authMethod":"none"}')).toEqual({
      installed: true,
      loggedIn: false,
    });
  });

  it("leaves the state unknown when the output is not the JSON", () => {
    expect(parseClaudeStatus("error: unknown command 'auth'")).toEqual({ installed: true });
    expect(parseClaudeStatus("")).toEqual({ installed: true });
  });
});

describe("parseCodexStatus", () => {
  it("keeps the method and drops the printed key", () => {
    const status = parseCodexStatus("Logged in using an API key - sk-proj-***ABCDE");
    expect(status).toEqual({ installed: true, loggedIn: true, method: "apikey" });
    expect(JSON.stringify(status)).not.toContain("sk-");
  });

  it("reads ChatGPT, signed out and unknown output", () => {
    expect(parseCodexStatus("Logged in using ChatGPT\n").method).toBe("subscription");
    expect(parseCodexStatus("Not logged in").loggedIn).toBe(false);
    expect(parseCodexStatus("boom")).toEqual({ installed: true });
  });
});
