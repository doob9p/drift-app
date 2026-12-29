import { mkdtemp, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readTail } from "../electron/claude-chat";
import { parseClaudeChat, readClaudeTranscript } from "../src/shared/claude-chat-core";
import { readCodexTranscript } from "../src/shared/codex-chat-core";
import { readGeminiTranscript } from "../src/shared/gemini-chat-core";

const row = (type: string, content: unknown) => `${JSON.stringify({ type, message: { content } })}\n`;
const use = (id: string, name: string, input: object) => row("assistant", [{ type: "tool_use", id, name, input }]);
const result = (id: string, content: unknown, is_error = true) =>
  row("user", [{ type: "tool_result", tool_use_id: id, content, is_error }]);

describe("failed tools", () => {
  it("keeps the reason of a Claude failure and drops the edit that was not applied", () => {
    const items = parseClaudeChat(
      use("a", "Bash", { command: "npm test" }) +
        result("a", "Exit code 1\nboom") +
        use("b", "Edit", { file_path: "a.ts", old_string: "1", new_string: "2" }) +
        result("b", "<tool_use_error>File has not been read</tool_use_error>") +
        use("c", "Edit", { file_path: "b.ts", old_string: "1", new_string: "2" }) +
        result("c", "The user doesn't want to proceed with this tool use.")
    );
    expect(items[0]).toMatchObject({ error: "Exit code 1\nboom" });
    expect(items[1]).toMatchObject({ error: "File has not been read" });
    expect(items.every((i) => i.kind === "tool" && !i.diff)).toBe(true);
    // Declined by the user: not a failure.
    expect(items[2]).not.toHaveProperty("error");
  });

  it("reads a Codex exit code", () => {
    const item = (payload: object) => `${JSON.stringify({ type: "response_item", payload })}\n`;
    const call = (id: string) => item({ type: "function_call", call_id: id, name: "exec_command", arguments: '{"cmd":"ls"}' });
    const output = (id: string, text: string) => item({ type: "function_call_output", call_id: id, output: text });
    const { items } = readCodexTranscript(
      call("a") + output("a", "Exit code: 2\nOutput:\nnope") + call("b") + output("b", "Exit code: 0\nOutput:\nok")
    );
    expect(items[0]).toMatchObject({ error: "Exit code: 2\nOutput:\nnope" });
    expect(items[1]).not.toHaveProperty("error");
  });

  it("reads a Gemini error", () => {
    const { items } = readGeminiTranscript(
      JSON.stringify({
        id: "m",
        type: "gemini",
        content: "",
        toolCalls: [
          {
            id: "a",
            name: "run_shell_command",
            args: { command: "ls" },
            status: "error",
            result: [{ functionResponse: { response: { error: "denied by sandbox" } } }],
          },
        ],
      })
    );
    expect(items[0]).toMatchObject({ error: "denied by sandbox" });
  });
});

describe("plan", () => {
  it("shows the plan as a reply", () => {
    expect(parseClaudeChat(use("p", "ExitPlanMode", { plan: "## Plan\n1. fix" }))).toMatchObject([
      { kind: "assistant", text: "## Plan\n1. fix" },
    ]);
  });
});

describe("earlier messages", () => {
  it("says there are more, and returns them when asked", () => {
    const text = Array.from({ length: 250 }, (_, i) => row("user", `q${i}`)).join("");
    expect(readClaudeTranscript(text)).toMatchObject({ more: true, items: { length: 200 } });
    expect(readClaudeTranscript(text, 400)).toMatchObject({ more: false, items: { length: 250 } });
  });

  it("reads further back in the file for a later page", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "drift-more-")), "s.jsonl");
    const big = "x".repeat(900_000);
    await writeFile(file, row("user", "first") + row("user", big) + row("user", big) + row("user", big));
    const { size } = await stat(file);
    const first = async (pages: number) => parseClaudeChat(await readTail(file, size, pages))[0];
    expect(await first(1)).not.toMatchObject({ text: "first" });
    expect(await first(2)).toMatchObject({ text: "first" });
  });
});
