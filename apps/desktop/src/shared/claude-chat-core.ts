/** Turns a Claude Code transcript (JSONL) into the messages a chat card shows. */

/** `id` stays the same across reads, so the view only adds what is new. */
export type DiffLine = { sign: "+" | "-"; text: string };
/** What an edit changed; `lines` is capped, the counts are not. */
export type ChatDiff = { file: string; add: number; del: number; lines: DiffLine[] };
export type ChatTodo = { id: string; text: string; status: "pending" | "in_progress" | "completed" };

export type ChatItem = { id: string; at?: string } & (
  | { kind: "user"; text: string; images?: string[] }
  /** `error`: the CLI's own notice that an API error ended the turn. */
  | { kind: "assistant"; text: string; error?: boolean }
  | { kind: "tool"; name: string; summary: string; done: boolean; description?: string; diff?: ChatDiff; error?: string }
  | { kind: "interrupted" }
);

/** The transcript says the last turn was cut off. */
export type TurnEnd = { kind: "interrupted" | "error"; at: string };

/** `more`: older messages were left out. */
export type ChatSnapshot = { rev: string; items: ChatItem[]; todos: ChatTodo[]; more?: boolean; ended?: TurnEnd };

export const MAX_DIFF_LINES = 80;

export const MAX_ITEMS = 200;
const ERROR_LINES = 8;
const ERROR_CHARS = 800;
/** The CLI reports these as errors, but it is the user who stopped the tool. */
const DECLINED = /^(The user doesn't want|\[Tool call interrupted|\[Request interrupted)/;

type Block = {
  type?: string;
  text?: string;
  name?: string;
  input?: Record<string, unknown>;
  id?: string;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
};

/** Text the CLI injects as a "user" turn that the user never typed. */
function userText(raw: string): string {
  // The CLI wraps a long paste in <pasted_content id="…">; only what was typed is shown.
  const text = raw
    .replace(/<pasted_content id="([^"]*)">\n?([\s\S]*?)\n?<\/pasted_content id="\1">/g, "$2")
    .trim();
  const command = /<command-name>([^<]*)<\/command-name>/.exec(text)?.[1]?.trim();
  if (command) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1]?.trim() ?? "";
    return args ? `${command} ${args}` : command;
  }
  if (/^(<local-command-|<system-reminder>|<task-notification>|<bash-|Caveat:)/.test(text)) return "";
  return text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
}

export function toolSummary(input: Record<string, unknown> | undefined): string {
  if (!input) return "";
  const pick =
    input.file_path ?? input.notebook_path ?? input.command ?? input.pattern ??
    input.query ?? input.url ?? input.description ?? input.skill;
  if (typeof pick !== "string") return "";
  const line = pick.split("\n")[0]!;
  return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}

/** The end of a failed tool's output: that is where the reason usually is. */
export function errorTail(output: unknown): string {
  const text = Array.isArray(output)
    ? (output as { text?: unknown }[]).map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n")
    : typeof output === "string" ? output : "";
  const lines = text.replace(/<\/?tool_use_error>/g, "").replace(/\x1b\[[0-9;]*m/g, "").trim().split("\n");
  return lines.slice(-ERROR_LINES).join("\n").slice(-ERROR_CHARS);
}

/** A tool that did not run through: its edit was not applied either. */
export function failTool(tool: Extract<ChatItem, { kind: "tool" }>, output: unknown): void {
  delete tool.diff;
  const text = errorTail(output);
  if (!DECLINED.test(text)) tool.error = text;
}

/** Lines that differ between two versions of a snippet (common edges dropped). */
function changed(before: string, after: string): DiffLine[] {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return [
    ...a.slice(head, a.length - tail).map((text) => ({ sign: "-" as const, text })),
    ...b.slice(head, b.length - tail).map((text) => ({ sign: "+" as const, text })),
  ];
}

export function toolDiff(name: string, input: Record<string, unknown> | undefined): ChatDiff | undefined {
  const file = input?.file_path;
  if (!input || typeof file !== "string") return undefined;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  let lines: DiffLine[];
  if (name === "Edit") lines = changed(str(input.old_string), str(input.new_string));
  else if (name === "Write") lines = changed("", str(input.content).replace(/\n$/, ""));
  else if (name === "MultiEdit" && Array.isArray(input.edits)) {
    lines = (input.edits as Record<string, unknown>[]).flatMap((e) => changed(str(e?.old_string), str(e?.new_string)));
  } else return undefined;
  return {
    file,
    add: lines.filter((l) => l.sign === "+").length,
    del: lines.filter((l) => l.sign === "-").length,
    lines: lines.slice(0, MAX_DIFF_LINES),
  };
}

export type ToolRun = { read: number; search: number; edit: number; run: number; other: number; add: number; del: number; files: string[] };

/** Counts behind "파일 2개 읽음, 검색 1회". */
export function summarizeTools(tools: ChatItem[]): ToolRun {
  const out: ToolRun = { read: 0, search: 0, edit: 0, run: 0, other: 0, add: 0, del: 0, files: [] };
  for (const tool of tools) {
    if (tool.kind !== "tool") continue;
    if (tool.diff) {
      out.add += tool.diff.add;
      out.del += tool.diff.del;
      if (!out.files.includes(tool.diff.file)) out.files.push(tool.diff.file);
    } else if (tool.name === "Read") out.read++;
    else if (tool.name === "Grep" || tool.name === "Glob") out.search++;
    else if (tool.name === "Bash") out.run++;
    else out.other++;
  }
  out.edit = out.files.length;
  return out;
}

export function parseClaudeChat(jsonl: string): ChatItem[] {
  return readClaudeTranscript(jsonl).items;
}

export function readClaudeTranscript(jsonl: string, limit = MAX_ITEMS): { items: ChatItem[]; todos: ChatTodo[]; more: boolean; ended?: TurnEnd } {
  let ended: TurnEnd | undefined;
  const items: ChatItem[] = [];
  let todos: ChatTodo[] = [];
  let created = 0;
  let when: string | undefined;
  const noteTodo = (name: string, input: Record<string, unknown>) => {
    const status = (v: unknown): ChatTodo["status"] =>
      v === "completed" || v === "in_progress" ? v : "pending";
    if (name === "TodoWrite" && Array.isArray(input.todos)) {
      todos = (input.todos as Record<string, unknown>[]).map((todo, i) => ({
        id: String(i + 1),
        text: String(todo?.content ?? ""),
        status: status(todo?.status),
      }));
    } else if (name === "TaskCreate") {
      // A finished list is over once a new task starts another one.
      if (todos.length && todos.every((todo) => todo.status === "completed")) todos = [];
      todos.push({ id: String(++created), text: String(input.subject ?? ""), status: "pending" });
    } else if (name === "TaskUpdate") {
      const id = String(input.taskId ?? "");
      if (input.status === "deleted") todos = todos.filter((todo) => todo.id !== id);
      else {
        const todo = todos.find((x) => x.id === id);
        if (todo && input.status) todo.status = status(input.status);
      }
    }
  };
  const running = new Map<string, Extract<ChatItem, { kind: "tool" }>>();
  let id = "";
  const addUser = (raw: string) => {
    if (raw.startsWith("[Request interrupted")) {
      items.push({ id, kind: "interrupted" });
      return;
    }
    const text = userText(raw);
    if (text) items.push({ id, at: when, kind: "user", text });
  };
  /** "[Image: source: …]" rows name the files behind the message before them. */
  const addImages = (content: unknown) => {
    const last = items[items.length - 1];
    if (last?.kind !== "user" || !Array.isArray(content)) return;
    for (const b of content as Block[]) {
      const file = /^\[Image: source: (.+)\]$/.exec(b.text?.trim() ?? "")?.[1];
      if (!file) continue;
      (last.images ??= []).push(file);
      last.text = last.text.replace(/\[Image #\d+\] ?/, "").trim();
    }
  };
  for (const [n, line] of jsonl.split("\n").entries()) {
    if (!line.startsWith("{")) continue;
    let row: {
      uuid?: string;
      timestamp?: string;
      type?: string;
      isMeta?: boolean;
      isSidechain?: boolean;
      isCompactSummary?: boolean;
      isApiErrorMessage?: boolean;
      message?: { content?: unknown };
      attachment?: { type?: string; prompt?: unknown; isMeta?: boolean };
    };
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row.isSidechain || row.isCompactSummary) continue;
    if (row.isMeta) {
      if (row.type === "user") addImages(row.message?.content);
      continue;
    }
    const rowId = row.uuid ?? `line${n}`;
    id = rowId;
    when = row.timestamp;
    // A message typed while Claude was working. A sub-agent's report arrives the same way, marked meta.
    if (row.type === "attachment" && row.attachment?.type === "queued_command") {
      if (typeof row.attachment.prompt === "string" && !row.attachment.isMeta) addUser(row.attachment.prompt);
      continue;
    }
    if (row.type !== "user" && row.type !== "assistant") continue;
    const content = row.message?.content;
    const blocks: Block[] =
      typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
    // Only the latest message row says how the turn stands.
    const cut = row.isApiErrorMessage
      ? "error"
      : row.type === "user" && blocks.some((b) => b.text?.startsWith("[Request interrupted"))
        ? "interrupted"
        : undefined;
    ended = cut && when ? { kind: cut, at: when } : undefined;
    for (const [at, b] of blocks.entries()) {
      id = `${rowId}:${at}`;
      if (b.type === "tool_result") {
        const tool = running.get(b.tool_use_id ?? "");
        if (tool) {
          tool.done = true;
          if (b.is_error) failTool(tool, b.content);
        }
      } else if (b.type === "text" && b.text?.trim()) {
        if (row.type === "user") addUser(b.text.trim());
        else items.push({ id, at: when, kind: "assistant", text: b.text.trim(), ...(row.isApiErrorMessage ? { error: true } : {}) });
      } else if (b.type === "tool_use" && row.type === "assistant" && b.name === "AskUserQuestion") {
        // What was asked is part of the conversation, not a tool run.
        const asked = (b.input?.questions as { question?: unknown }[] | undefined) ?? [];
        for (const [i, q] of asked.entries()) {
          if (typeof q.question === "string") items.push({ id: `${id}:${i}`, kind: "assistant", text: q.question });
        }
      } else if (b.type === "tool_use" && row.type === "assistant" && b.name === "ExitPlanMode" && typeof b.input?.plan === "string") {
        // The plan is what the user is asked to approve.
        items.push({ id, at: when, kind: "assistant", text: b.input.plan.trim() });
      } else if (b.type === "tool_use" && row.type === "assistant") {
        const name = b.name ?? "";
        if (b.input) noteTodo(name, b.input);
        // The task list has its own panel; as tool runs they are only noise.
        if (/^(TodoWrite|TaskCreate|TaskUpdate|TaskList|TaskGet)$/.test(name)) continue;
        const description = b.input?.description;
        const diff = toolDiff(name, b.input);
        const tool: Extract<ChatItem, { kind: "tool" }> = {
          id,
          kind: "tool",
          name,
          summary: toolSummary(b.input),
          done: false,
          ...(typeof description === "string" && description ? { description } : {}),
          ...(diff ? { diff } : {}),
        };
        if (b.id) running.set(b.id, tool);
        items.push(tool);
      }
    }
  }
  return { items: items.slice(-limit), todos, more: items.length > limit, ...(ended ? { ended } : {}) };
}
