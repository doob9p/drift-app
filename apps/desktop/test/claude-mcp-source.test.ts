import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { MCP_SESSIONS_SOURCE } from "../electron/claude-host";

describe("Drift MCP server script", () => {
  it("parses (a quoting slip here breaks every drift MCP tool)", () => {
    expect(() => new Script(MCP_SESSIONS_SOURCE)).not.toThrow();
  });

  it("lists the pdf_* tools and routes them to the board", () => {
    for (const name of ["pdf_view", "pdf_annotate", "pdf_goto", "pdf_locate", "pdf_clear", "pdf_compare", "pdf_refs"]) {
      expect(MCP_SESSIONS_SOURCE).toContain(`name: "${name}"`);
    }
    expect(MCP_SESSIONS_SOURCE).toContain('params.name.startsWith("pdf_")');
  });
});
