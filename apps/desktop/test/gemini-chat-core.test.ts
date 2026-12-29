import { describe, expect, it } from "vitest";
import { readGeminiTranscript } from "../src/shared/gemini-chat-core";
import { geminiInputShown } from "../src/renderer/gemini-screen";

const jsonl = (...rows: object[]) => rows.map((r) => JSON.stringify(r)).join("\n");
const user = (id: string, ...texts: string[]) => ({ id, type: "user", content: texts.map((text) => ({ text })) });
const said = (items: ReturnType<typeof readGeminiTranscript>["items"]) =>
  items.map((i) => (i.kind === "user" || i.kind === "assistant" ? i.text : i.kind));

describe("readGeminiTranscript", () => {
  it("drops injected context and referenced file bodies", () => {
    const { items } = readGeminiTranscript(
      jsonl(
        { sessionId: "s", kind: "main" },
        user("1", "<session_context>\n</session_context>"),
        user("2", "봐줘 @a.ts", "\n--- Content from referenced files ---", "secret body"),
        { id: "3", type: "user", content: [{ functionResponse: {} }] },
        { id: "4", type: "info", content: "Request cancelled." }
      )
    );
    expect(said(items)).toEqual(["봐줘 @a.ts", "interrupted"]);
  });

  it("applies rewind and patch records", () => {
    const { items } = readGeminiTranscript(
      jsonl(
        user("1", "one"),
        user("2", "two"),
        { $rewindTo: "2" },
        user("3", "three"),
        { $patch: { updates: [{ id: "1", content: [{ text: "ONE" }] }] } }
      )
    );
    expect(said(items)).toEqual(["ONE", "three"]);
  });

  it("updates a tool call in place, with diffs and todos", () => {
    const call = (status: string) => ({
      id: "g",
      type: "gemini",
      content: "",
      toolCalls: [
        { id: "e", name: "replace", args: { file_path: "a.ts", old_string: "a", new_string: "b" }, status },
        { id: "t", name: "write_todos", args: { todos: [{ description: "x", status: "completed" }] }, status },
      ],
    });
    const { items, todos } = readGeminiTranscript(jsonl(call("scheduled"), call("success")));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: "Edit", done: true, diff: { add: 1, del: 1 } });
    expect(todos).toEqual([{ id: "1", text: "x", status: "completed" }]);
  });
});

describe("geminiInputShown", () => {
  it("sees the input box but not dialogs", () => {
    expect(geminiInputShown(" >   Type your message or @path/to/file\n workspace")).toBe(true);
    expect(geminiInputShown(" > /theme\n│ (Use Enter to select, Esc to close) │")).toBe(false);
    expect(geminiInputShown("│ Apply this change?\n│ ● 1. Allow once")).toBe(false);
  });
});
