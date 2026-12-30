import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({}));

import { parseMcpList } from "../electron/claude-mcp";

describe("claude mcp list output", () => {
  it("reads the state of each server and skips other lines", () => {
    const out = [
      "Checking MCP server health…",
      "",
      "claude.ai Google Drive: https://example.com/mcp - ✔ Connected",
      "claude.ai Slack: https://example.com/slack - ! Needs authentication",
      "pencil: /Applications/Pencil.app/mcp-server --app desktop - ✘ Failed to connect",
      "plugin:demo:tools: npx -y demo - ✓ Connected",
    ].join("\r\n");
    expect(parseMcpList(out).map((s) => [s.name, s.state])).toEqual([
      ["claude.ai Google Drive", "connected"],
      ["claude.ai Slack", "auth"],
      ["pencil", "failed"],
      ["plugin:demo:tools", "connected"],
    ]);
  });

  it("keeps the target and the whole error of a failed server", () => {
    const [s] = parseMcpList('asana: https://example.com/sse - ✘ Failed to connect — HTTP 410: {"type":"error"}');
    expect(s).toEqual({
      name: "asana",
      target: "https://example.com/sse",
      state: "failed",
      detail: 'Failed to connect — HTTP 410: {"type":"error"}',
    });
  });
});
