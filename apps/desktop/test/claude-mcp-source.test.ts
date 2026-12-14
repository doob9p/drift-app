import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { MCP_SESSIONS_SOURCE } from "../electron/claude-host";

describe("Drift MCP server script", () => {
  it("parses (a quoting slip here breaks every drift MCP tool)", () => {
    expect(() => new Script(MCP_SESSIONS_SOURCE)).not.toThrow();
  });

  it("lists pdf_view and routes it to the board", () => {
    expect(MCP_SESSIONS_SOURCE).toContain('name: "pdf_view"');
    expect(MCP_SESSIONS_SOURCE).toContain('params.name === "pdf_view"');
  });
});
