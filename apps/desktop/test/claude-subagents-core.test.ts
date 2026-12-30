import { describe, expect, it } from "vitest";
import {
  emptySubagentState,
  formatElapsed,
  hasRunningSubagent,
  isSubagentHook,
  reduceSubagentHook,
  summarizeSubagents,
  summarizeTool,
  visibleSubagents,
  type ClaudeSubagentState,
} from "../src/shared/claude-subagents-core";
import { subagentHookStatus } from "../electron/claude-hooks";

type Hook = [event: string, raw: Record<string, unknown>, now?: number];

function run(hooks: Hook[], start = emptySubagentState()): ClaudeSubagentState {
  return hooks.reduce((s, [e, raw, now]) => reduceSubagentHook(s, e, { hook_event_name: e, ...raw }, now ?? 0), start);
}

const launch = (id: string, desc: string): Hook => [
  "PreToolUse",
  { tool_name: "Agent", tool_use_id: `tu-${id}`, tool_input: { description: desc, run_in_background: true } },
];
const start = (id: string, now = 0): Hook => ["SubagentStart", { agent_id: id, agent_type: "general-purpose" }, now];
const launched = (id: string, desc: string): Hook => [
  "PostToolUse",
  {
    tool_name: "Agent",
    tool_use_id: `tu-${id}`,
    tool_input: { description: desc },
    tool_response: { status: "async_launched", agentId: id, description: desc },
  },
];

describe("reduceSubagentHook", () => {
  it("tracks background agents from launch to stop", () => {
    const s = run([
      launch("a", "Build glTF engine"),
      start("a", 1000),
      launched("a", "Build glTF engine"),
      ["PreToolUse", { agent_id: "a", tool_name: "Edit", tool_input: { file_path: "/x/gltf-engine.ts" } }],
    ]);
    const [r] = visibleSubagents(s);
    expect(r).toMatchObject({
      id: "a",
      label: "Build glTF engine",
      status: "running",
      startedAt: 1000,
      lastTool: "Edit gltf-engine.ts",
    });
    const done = run([["SubagentStop", { agent_id: "a" }, 5000]], s);
    expect(visibleSubagents(done)[0]).toMatchObject({ status: "done", endedAt: 5000 });
  });

  it("fixes labels when parallel launches start out of order", () => {
    const s = run([
      launch("a", "Engine"),
      launch("b", "Viewer"),
      start("b"),
      start("a"),
      launched("a", "Engine"),
      launched("b", "Viewer"),
    ]);
    const byId = Object.fromEntries(visibleSubagents(s).map((r) => [r.id, r.label]));
    expect(byId).toEqual({ a: "Engine", b: "Viewer" });
    expect(s.pending).toEqual([]);
  });

  it("hides subagents that no Agent tool call started", () => {
    const s = run([start("internal")]);
    expect(s.runs).toHaveLength(1);
    expect(visibleSubagents(s)).toEqual([]);
  });

  it("finishes a foreground agent on its PostToolUse and fails on PostToolUseFailure", () => {
    const fg = run([
      launch("a", "Search"),
      start("a"),
      ["PostToolUse", { tool_name: "Agent", tool_use_id: "tu-a", tool_response: { status: "completed" } }, 9],
    ]);
    expect(visibleSubagents(fg)[0]).toMatchObject({ status: "done", endedAt: 9 });
    const bad = run([
      launch("b", "Search"),
      start("b"),
      ["PostToolUseFailure", { tool_name: "Agent", tool_use_id: "tu-b" }, 7],
    ]);
    expect(visibleSubagents(bad)[0]).toMatchObject({ status: "error", endedAt: 7 });
  });

  it("marks waiting on a subagent's permission prompt and resumes on its next tool", () => {
    const base = run([launch("a", "X"), start("a")]);
    const waiting = run([["Notification", { agent_id: "a", notification_type: "permission_prompt" }]], base);
    expect(visibleSubagents(waiting)[0].status).toBe("waiting");
    const back = run([["PreToolUse", { agent_id: "a", tool_name: "Bash", tool_input: { command: "npm test" } }]], waiting);
    expect(visibleSubagents(back)[0]).toMatchObject({ status: "running", lastTool: "Bash npm test" });
  });

  it("clears finished runs on the next prompt and everything on a new session", () => {
    const s = run([launch("a", "A"), start("a"), launch("b", "B"), start("b"), ["SubagentStop", { agent_id: "a" }]]);
    const next = run([["UserPromptSubmit", { prompt: "hi" }]], s);
    expect(next.runs.map((r) => r.id)).toEqual(["b"]);
    expect(run([["SessionStart", { source: "compact" }]], next)).toBe(next);
    expect(run([["SessionStart", { source: "clear" }]], next).runs).toEqual([]);
  });

  it("replays a real Claude Code 2.1 run: finish notices are prompts but keep the list", () => {
    const notice = (id: string, status: string) =>
      `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>tu-${id}</tool-use-id>\n<status>${status}</status>\n<summary>Agent finished</summary>\n</task-notification>`;
    const s = run([
      ["SessionStart", { source: "startup" }],
      ["UserPromptSubmit", { prompt: "Use the Agent tool twice in parallel" }],
      launch("a", "List files"),
      start("a", 10),
      launched("a", "List files"),
      launch("b", "Read a.txt"),
      start("b", 20),
      launched("b", "Read a.txt"),
      ["PreToolUse", { agent_id: "a", agent_type: "general-purpose", tool_name: "Bash", tool_input: { command: "ls" } }],
      ["Stop", {}],
      ["PreToolUse", { agent_id: "b", agent_type: "general-purpose", tool_name: "Read", tool_input: { file_path: "/w/a.txt" } }],
      ["SubagentStop", { agent_id: "a", agent_type: "general-purpose" }, 30],
      ["UserPromptSubmit", { prompt: notice("a", "completed") }],
      ["SubagentStop", { agent_id: "b", agent_type: "general-purpose" }, 40],
      ["UserPromptSubmit", { prompt: notice("b", "failed") }, 41],
      ["Stop", {}],
    ]);
    expect(visibleSubagents(s).map((r) => [r.label, r.status, r.lastTool])).toEqual([
      ["List files", "done", "Bash ls"],
      ["Read a.txt", "error", "Read a.txt"],
    ]);
    expect(summarizeSubagents(visibleSubagents(s))).toMatchObject({ total: 2, finished: 2, status: "error" });
  });

  it("runs a finished agent again when it is resumed", () => {
    const s = run([launch("a", "A"), start("a"), ["SubagentStop", { agent_id: "a" }, 5], start("a", 9)]);
    expect(visibleSubagents(s)[0]).toMatchObject({ status: "running", startedAt: 9, endedAt: undefined });
  });

  it("returns the same state for hooks it does not care about", () => {
    const s = run([launch("a", "A"), start("a")]);
    expect(reduceSubagentHook(s, "PreToolUse", { tool_name: "Read" }, 0)).toBe(s);
    expect(reduceSubagentHook(s, "Stop", {}, 0)).toBe(s);
    expect(reduceSubagentHook(s, "PreToolUse", "not json", 0)).toBe(s);
  });
});

describe("hasRunningSubagent", () => {
  it("stays true after the parent's turn until the background agent stops", () => {
    const s = run([launch("a", "Engine"), start("a"), launched("a", "Engine"), ["Stop", {}]]);
    expect(hasRunningSubagent(s)).toBe(true);
    expect(hasRunningSubagent(run([["SubagentStop", { agent_id: "a" }]], s))).toBe(false);
  });
});

describe("summarizeSubagents", () => {
  it("reports progress, strongest status and when all settled", () => {
    const s = run([launch("a", "A"), start("a"), launch("b", "B"), start("b"), ["SubagentStop", { agent_id: "a" }, 40]]);
    expect(summarizeSubagents(visibleSubagents(s))).toEqual({ total: 2, finished: 1, status: "running", settledAt: undefined });
    const all = run([["SubagentStop", { agent_id: "b" }, 90]], s);
    expect(summarizeSubagents(visibleSubagents(all))).toEqual({ total: 2, finished: 2, status: "done", settledAt: 90 });
    expect(summarizeSubagents([])).toBeNull();
  });
});

describe("summarizeTool", () => {
  it.each([
    ["Edit", { file_path: "/a/b/c.ts" }, "Edit c.ts"],
    ["Bash", { command: "npm test\nmore" }, "Bash npm test"],
    ["Grep", { pattern: "foo" }, "Grep foo"],
    ["WebFetch", { url: "https://example.com/x" }, "WebFetch example.com"],
    ["mcp__drift__web_open", { url: "http://localhost:3000" }, "web_open localhost:3000"],
    ["TodoWrite", { todos: [] }, "TodoWrite"],
  ])("%s", (name, input, out) => {
    expect(summarizeTool(name, input)).toBe(out);
  });
});

describe("hook helpers", () => {
  it("detects subagent hooks", () => {
    expect(isSubagentHook("SubagentStart", {})).toBe(true);
    expect(isSubagentHook("PreToolUse", { agent_id: "a" })).toBe(true);
    expect(isSubagentHook("PreToolUse", { tool_name: "Edit" })).toBe(false);
  });
  it("never lets a subagent hook relight a finished card", () => {
    expect(subagentHookStatus("done", "running")).toBe("done");
    expect(subagentHookStatus("done", "waiting")).toBe("waiting");
    expect(subagentHookStatus("waiting", "running")).toBe("running");
    expect(subagentHookStatus(undefined, "running")).toBe("running");
  });
  it("formats elapsed time", () => {
    expect(formatElapsed(252_000)).toBe("4:12");
    expect(formatElapsed(3_729_000)).toBe("1:02:09");
  });
});
