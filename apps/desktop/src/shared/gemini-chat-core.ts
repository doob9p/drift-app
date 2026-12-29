/** Turns a Gemini CLI chat file (JSONL) into the messages a chat card shows. */
import { errorTail, MAX_ITEMS, toolDiff, toolSummary, type ChatItem, type ChatTodo } from "./claude-chat-core";

/** Context the CLI adds to a "user" message that the user never typed. */
const INJECTED = /^<(session_context|loaded_context|hook_context|state_snapshot)\b/;
/** Everything from here on is the text of @-mentioned files. */
const REFERENCED = /^\s*--- Content from referenced files ---/;
/** Gemini's tool names in the words the chat view knows. */
const NAMES: Record<string, string> = {
  run_shell_command: "Bash",
  read_file: "Read",
  read_many_files: "Read",
  grep_search: "Grep",
  search_file_content: "Grep",
  glob: "Glob",
  replace: "Edit",
  write_file: "Write",
  google_web_search: "WebSearch",
  web_fetch: "WebFetch",
};

type ToolCall = { id?: string; name?: string; args?: Record<string, unknown>; status?: string; result?: unknown; resultDisplay?: unknown };
type Message = { id: string; type?: string; timestamp?: string; content?: unknown; toolCalls?: ToolCall[] };
type Patch = { id?: string; content?: unknown };
type Row = Partial<Message> & {
  $set?: { messages?: Message[] };
  $rewindTo?: string;
  $patch?: Patch & { updates?: Patch[]; removeIds?: string[]; orderIds?: string[] };
};

/** The messages left after the file's edits, the way the CLI itself replays them. */
function replay(jsonl: string): Message[] {
  const messages = new Map<string, Message>();
  const patch = (p: Patch) => {
    const found = messages.get(p.id ?? "");
    if (found && p.content !== undefined) found.content = p.content;
  };
  for (const line of jsonl.split("\n")) {
    if (!line.startsWith("{")) continue;
    let row: Row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof row.$rewindTo === "string") {
      const ids = [...messages.keys()];
      const from = ids.indexOf(row.$rewindTo);
      for (const id of ids.slice(Math.max(from, 0))) messages.delete(id);
    } else if (row.$patch) {
      patch(row.$patch);
      row.$patch.updates?.forEach(patch);
      row.$patch.removeIds?.forEach((id) => messages.delete(id));
      for (const id of row.$patch.orderIds ?? []) {
        const found = messages.get(id);
        if (!found) continue;
        messages.delete(id);
        messages.set(id, found);
      }
    } else if (Array.isArray(row.$set?.messages)) {
      messages.clear();
      for (const m of row.$set.messages) messages.set(m.id, m);
    } else if (row.id && row.type) messages.set(row.id, row as Message);
  }
  return [...messages.values()];
}

/** What a failed call returned. */
function errorText(call: ToolCall): string {
  const first = Array.isArray(call.result) ? (call.result[0] as { functionResponse?: { response?: { error?: unknown } } }) : undefined;
  return errorTail(first?.functionResponse?.response?.error ?? call.resultDisplay);
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  const out: string[] = [];
  for (const part of content as { text?: unknown }[]) {
    if (typeof part?.text !== "string") continue;
    if (REFERENCED.test(part.text)) break;
    const text = part.text.trim();
    if (text && !INJECTED.test(text)) out.push(text);
  }
  return out.join("\n");
}

export function readGeminiTranscript(jsonl: string, limit = MAX_ITEMS): { items: ChatItem[]; todos: ChatTodo[]; more: boolean } {
  const items: ChatItem[] = [];
  let todos: ChatTodo[] = [];
  for (const message of replay(jsonl)) {
    const id = `gemini:${message.id}`;
    const at = message.timestamp;
    const text = messageText(message.content);
    if (message.type === "user" && text) items.push({ id, at, kind: "user", text });
    else if (message.type === "info" && text === "Request cancelled.") items.push({ id, kind: "interrupted" });
    else if (message.type === "gemini") {
      if (text) items.push({ id, at, kind: "assistant", text });
      for (const [n, call] of (message.toolCalls ?? []).entries()) {
        const args = call.args ?? {};
        if (call.name === "write_todos" && Array.isArray(args.todos)) {
          todos = (args.todos as { description?: unknown; status?: unknown }[])
            .filter((todo) => todo.status !== "cancelled")
            .map((todo, i) => ({
              id: String(i + 1),
              text: String(todo.description ?? ""),
              status: todo.status === "completed" || todo.status === "in_progress" ? todo.status : "pending",
            }));
          continue;
        }
        const name = NAMES[call.name ?? ""] ?? call.name ?? "";
        const failed = call.status === "error" || call.status === "cancelled";
        const diff = failed ? undefined : toolDiff(name, args);
        const description = args.description;
        items.push({
          id: `${id}:${call.id ?? n}`,
          kind: "tool",
          name,
          summary: toolSummary(args),
          done: failed || call.status === "success",
          ...(typeof description === "string" && description ? { description } : {}),
          ...(diff ? { diff } : {}),
          ...(call.status === "error" ? { error: errorText(call) } : {}),
        });
      }
    }
  }
  return { items: items.slice(-limit), todos, more: items.length > limit };
}
