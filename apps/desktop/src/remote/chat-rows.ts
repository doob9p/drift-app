/** Transcript items → what a messenger-style conversation shows. No DOM here. */
import type { ChatItem } from "../shared/claude-chat-core";

export type ToolItem = Extract<ChatItem, { kind: "tool" }>;

export type ChatRow =
  | { type: "date"; at: string }
  /** `head`: the first of the agent's turn, shown with its name. */
  | { type: "mine"; text: string }
  | { type: "theirs"; text: string; error: boolean; head: boolean }
  /** Consecutive tool calls, folded into one line. */
  | { type: "tools"; id: string; tools: ToolItem[]; head: boolean }
  | { type: "interrupted" };

const valid = (at: string | undefined): Date | null => {
  const date = at ? new Date(at) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

export function chatRows(items: ChatItem[]): ChatRow[] {
  const rows: ChatRow[] = [];
  let day = "";
  for (const item of items) {
    const date = valid(item.at);
    if (date && date.toDateString() !== day) {
      day = date.toDateString();
      rows.push({ type: "date", at: item.at! });
    }
    const last = rows[rows.length - 1];
    const head = !last || last.type === "date" || last.type === "mine" || last.type === "interrupted";
    if (item.kind === "tool") {
      if (last?.type === "tools") last.tools.push(item);
      else rows.push({ type: "tools", id: item.id, tools: [item], head });
      continue;
    }
    if (item.kind === "interrupted") {
      rows.push({ type: "interrupted" });
      continue;
    }
    rows.push(
      item.kind === "user"
        ? { type: "mine", text: item.text }
        : { type: "theirs", text: item.text, error: !!item.error, head }
    );
  }
  return rows;
}
