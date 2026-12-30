import { describe, expect, it } from "vitest";
import { parseClaudeChat, readClaudeTranscript } from "../src/shared/claude-chat-core";

/** What was said, without the ids and run state the view uses. */
const said = (text: string) => parseClaudeChat(text).map(({ id: _id, ...rest }) => ({ ...rest, done: undefined, at: undefined }));
const jsonl = (...rows: object[]) => rows.map((r) => JSON.stringify(r)).join("\n");
const user = (content: unknown, extra: object = {}) => ({ type: "user", message: { content }, ...extra });
const assistant = (...content: object[]) => ({ type: "assistant", message: { content } });

describe("parseClaudeChat", () => {
  it("keeps what was said and the tools run, not thinking or tool results", () => {
    expect(
      said(
        jsonl(
          user("고쳐줘"),
          assistant({ type: "thinking", thinking: "…" }),
          assistant({ type: "text", text: "확인할게요." }),
          assistant({ type: "tool_use", name: "Bash", input: { command: "git status\nls" } }),
          user([{ type: "tool_result", content: "clean" }])
        )
      )
    ).toEqual([
      { kind: "user", text: "고쳐줘" },
      { kind: "assistant", text: "확인할게요." },
      { kind: "tool", name: "Bash", summary: "git status" },
    ]);
  });

  it("drops injected turns and shows slash commands as typed", () => {
    expect(
      said(
        jsonl(
          user("meta", { isMeta: true }),
          user("side", { isSidechain: true }),
          user("<local-command-stdout>x</local-command-stdout>"),
          user("<command-name>/model</command-name><command-args>opus</command-args>"),
          user([{ type: "text", text: "[Request interrupted by user]" }]),
          { type: "attachment", attachment: { type: "queued_command", prompt: "이것도" } },
          { type: "attachment", attachment: { type: "queued_command", prompt: '<agent-message from="a1">보고</agent-message>', isMeta: true } }
        )
      )
    ).toEqual([{ kind: "user", text: "/model opus" }, { kind: "interrupted" }, { kind: "user", text: "이것도" }]);
  });

  it("unwraps a long paste, so the view can match it to what was sent", () => {
    const wrapped = '[Image #1] \n\n<pasted_content id="a003">\n첫 줄\n\n둘째 줄\n</pasted_content id="a003">\n';
    expect(said(jsonl(user(wrapped)))).toMatchObject([{ kind: "user", text: "[Image #1] \n\n첫 줄\n\n둘째 줄" }]);
  });

  it("shows a question as something Claude said", () => {
    const ask = assistant({ type: "tool_use", name: "AskUserQuestion", input: { questions: [{ question: "배포할까요?" }] } });
    expect(said(jsonl(ask))).toEqual([{ kind: "assistant", text: "배포할까요?" }]);
  });

  it("skips a line cut off by the tail read", () => {
    expect(said(`ent":"x"}}\n{"broken\n${jsonl(user("hi"))}`)).toEqual([{ kind: "user", text: "hi" }]);
  });

  it("keeps ids stable and marks a tool done once its result is in", () => {
    const call = { ...assistant({ type: "tool_use", id: "t1", name: "Read", input: { file_path: "a.ts" } }), uuid: "u1" };
    expect(parseClaudeChat(jsonl(call))).toMatchObject([{ id: "u1:0", done: false }]);
    expect(parseClaudeChat(jsonl(call, user([{ type: "tool_result", tool_use_id: "t1" }])))).toMatchObject([
      { id: "u1:0", done: true },
    ]);
  });

  it("keeps what an edit changed, without the lines it left alone", () => {
    const edit = assistant({
      type: "tool_use",
      name: "Edit",
      input: { file_path: "/p/a.css", old_string: ".a {\n  x: 1;\n}", new_string: ".a {\n  x: 2;\n  y: 3;\n}" },
    });
    expect(parseClaudeChat(jsonl(edit))).toMatchObject([
      { diff: { file: "/p/a.css", add: 2, del: 1, lines: [{ sign: "-" }, { sign: "+" }, { sign: "+" }] } },
    ]);
  });

  it("follows the task list through create and update", () => {
    const call = (name: string, input: object) => assistant({ type: "tool_use", name, input });
    const { todos } = readClaudeTranscript(
      jsonl(
        call("TaskCreate", { subject: "찾기" }),
        call("TaskCreate", { subject: "고치기" }),
        call("TaskUpdate", { taskId: "1", status: "completed" }),
        call("TaskUpdate", { taskId: "2", status: "in_progress" })
      )
    );
    expect(todos.map((x) => `${x.text}:${x.status}`)).toEqual(["찾기:completed", "고치기:in_progress"]);
  });
});
