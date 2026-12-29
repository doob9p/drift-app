import { describe, expect, it } from "vitest";
import { readCodexTranscript } from "../src/shared/codex-chat-core";
import { codexInputShown, codexTrustFolder } from "../src/renderer/codex-screen";

let ordinal = 0;
const row = (type: string, payload: object) => JSON.stringify({ ordinal: ++ordinal, type, payload });
const item = (payload: object) => row("response_item", payload);
const message = (role: string, ...texts: string[]) =>
  item({ type: "message", role, content: texts.map((text) => ({ type: "input_text", text })) });

describe("readCodexTranscript", () => {
  it("keeps what was typed and said, not injected context", () => {
    const { items } = readCodexTranscript(
      [
        message("developer", "You are Codex"),
        message("user", "<environment_context>\n</environment_context>", "# AGENTS.md instructions for /x"),
        message("user", "<image name=[Image #1]>", "</image>", "<div> 고쳐줘"),
        message("assistant", "네"),
        "{broken",
        row("event_msg", { type: "turn_aborted" }),
      ].join("\n")
    );
    expect(items.map((i) => [i.kind, "text" in i ? i.text : ""])).toEqual([
      ["user", "<div> 고쳐줘"],
      ["assistant", "네"],
      ["interrupted", ""],
    ]);
  });

  it("names tool runs and marks finished ones", () => {
    const script = 'const r = await tools.exec_command({cmd:"rg \\"a b\\"",max_output_tokens:1});';
    const { items } = readCodexTranscript(
      [
        item({ type: "custom_tool_call", name: "exec", input: script, call_id: "a" }),
        item({ type: "custom_tool_call_output", call_id: "a" }),
        item({ type: "function_call", name: "shell_command", arguments: '{"command":"ls"}', call_id: "b" }),
        item({ type: "custom_tool_call", name: "apply_patch", input: "*** Begin Patch\n*** Update File: src/a.ts\n" }),
        item({ type: "web_search_call", action: { query: "q" } }),
      ].join("\n")
    );
    expect(items.map((i) => (i.kind === "tool" ? [i.name, i.summary, i.done] : []))).toEqual([
      ["Bash", 'rg "a b"', true],
      ["Bash", "ls", false],
      ["Edit", "src/a.ts", false],
      ["WebSearch", "q", true],
    ]);
  });
});

describe("codexInputShown", () => {
  it("sees the input box but not menus", () => {
    expect(codexInputShown("› Ask Codex to do anything\n  GPT · ~/x\n  ? for shortcuts")).toBe(true);
    expect(codexInputShown("  Select Model\n› 1. GPT\n  enter select · esc back")).toBe(false);
    expect(codexInputShown("› 1. Yes, proceed\n  Press enter to confirm or esc to cancel")).toBe(false);
    expect(codexInputShown("$ ")).toBe(false);
  });
});

describe("codex edits and plans", () => {
  const patch = "*** Begin Patch\n*** Update File: a.txt\n@@\n-world\n+there\n*** Add File: b.txt\n+hi\n*** End Patch";
  const edits = (lines: string[]) =>
    readCodexTranscript(lines.join("\n")).items.map((i) =>
      i.kind === "tool" && i.diff ? [i.diff.file, i.diff.add, i.diff.del] : null
    );

  it("reads a patch from a direct call or an exec script", () => {
    const want = [["a.txt", 1, 1], ["b.txt", 1, 0]];
    expect(edits([item({ type: "custom_tool_call", name: "apply_patch", input: patch })])).toEqual(want);
    const script = `await tools.apply_patch(${JSON.stringify(patch)});`;
    expect(edits([item({ type: "custom_tool_call", name: "exec", input: script })])).toEqual(want);
  });

  it("shows a FileChange record once, instead of the call", () => {
    const changes = { "/x/a.txt": { type: "update", unified_diff: "@@ -1 +1 @@\n-world\n+there\n" } };
    expect(
      edits([
        item({ type: "custom_tool_call", name: "apply_patch", input: patch, call_id: "p" }),
        row("event_msg", { type: "item_completed", item: { type: "FileChange", status: "completed", changes } }),
        item({ type: "custom_tool_call_output", call_id: "p" }),
      ])
    ).toEqual([["/x/a.txt", 1, 1]]);
  });

  it("turns update_plan into the task list", () => {
    const script = 'await tools.update_plan({plan:[{step:"읽기",status:"completed"},{step:"고치기",status:"in_progress"}]});';
    const { todos, items } = readCodexTranscript(item({ type: "custom_tool_call", name: "exec", input: script }));
    expect(todos.map((t) => [t.text, t.status])).toEqual([["읽기", "completed"], ["고치기", "in_progress"]]);
    expect(items).toEqual([]);
  });
});

describe("codexTrustFolder", () => {
  const screen = [
    "  Folder access",
    "  /Users/me/work/app",
    "",
    "  Trust this folder? Codex can read, edit, and run files here, subject to your",
    "  permission settings.",
    "",
    "› 1. Trust and continue",
    "  2. Back to Agent Command Center",
    "",
    "  enter continue · esc back · ^c quit",
  ].join("\n");

  it("reads the folder while Enter would accept it", () => {
    expect(codexTrustFolder(screen)).toBe("/Users/me/work/app");
  });

  it("is off when the other choice is selected or the screen moved on", () => {
    const other = screen.replace("› 1.", "  1.").replace("  2.", "› 2.");
    expect(codexTrustFolder(other)).toBeNull();
    expect(codexTrustFolder(`${screen}\n› Ask Codex\n  GPT · ~/x\n  ? for shortcuts`)).toBeNull();
  });
});
