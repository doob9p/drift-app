import { describe, expect, it } from "vitest";
import { chatRows } from "../src/remote/chat-rows";
import type { ChatItem } from "../src/shared/claude-chat-core";

const at = (minute: number) => new Date(2026, 0, 2, 10, minute).toISOString();
const tool = (id: string): ChatItem => ({ id, at: at(1), kind: "tool", name: "Bash", summary: "ls", done: true });

describe("remote chat rows", () => {
  it("folds tool calls into the agent's turn", () => {
    const rows = chatRows(
      [
        { id: "1", at: at(0), kind: "user", text: "a" },
        { id: "2", at: at(1), kind: "assistant", text: "b" },
        tool("3"),
        tool("4"),
        { id: "5", at: at(1), kind: "assistant", text: "c" },
        { id: "6", at: at(1), kind: "assistant", text: "d" },
      ]
    );
    expect(rows.map((r) => r.type)).toEqual(["date", "mine", "theirs", "tools", "theirs", "theirs"]);
    expect(rows[2]).toMatchObject({ head: true });
    expect(rows[3]).toMatchObject({ head: false, tools: [{ id: "3" }, { id: "4" }] });
    expect(rows[4]).toMatchObject({ head: false });
  });

  it("starts a new date and avatar on a new day", () => {
    const rows = chatRows(
      [
        { id: "1", at: at(0), kind: "assistant", text: "a" },
        { id: "2", at: new Date(2026, 0, 3, 9).toISOString(), kind: "assistant", text: "b" },
      ]
    );
    expect(rows.map((r) => r.type)).toEqual(["date", "theirs", "date", "theirs"]);
    expect(rows[3]).toMatchObject({ head: true });
  });
});
