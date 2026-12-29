/** Turns a Codex rollout (JSONL) into the messages a chat card shows. */
import { failTool, MAX_DIFF_LINES, MAX_ITEMS, type ChatDiff, type ChatItem, type ChatTodo, type DiffLine } from "./claude-chat-core";

/** Context Codex adds as a "user" message that the user never typed. */
const INJECTED =
  /^(<(environment_context|user_instructions|turn_aborted|user_action|skill|subagent_notification|recommended_plugins|permissions|hook_prompt)\b|# AGENTS\.md instructions)/;
/** Wrapper parts around an attached picture. */
const IMAGE_TAG = /^(<image\b[^>]*>|<\/image>)$/;

type Payload = {
  type?: string;
  role?: string;
  content?: { type?: string; text?: string }[];
  name?: string;
  input?: unknown;
  arguments?: unknown;
  call_id?: string;
  output?: unknown;
  action?: { query?: string };
  item?: { type?: string; status?: string; changes?: Record<string, Change> };
};
type Change = { type?: string; content?: string; unified_diff?: string };
type Tool = Extract<ChatItem, { kind: "tool" }>;

const clip = (text: string) => {
  const line = text.split("\n")[0]!;
  return line.length > 120 ? `${line.slice(0, 120)}…` : line;
};

function messageText(content: Payload["content"]): string {
  return (content ?? [])
    .map((part) => part.text?.trim() ?? "")
    .filter((text) => text && !INJECTED.test(text) && !IMAGE_TAG.test(text))
    .join("\n");
}

/** `"ls -a"` inside the script or argument JSON an exec call carries. */
function quoted(source: string, key: string): string {
  const found = new RegExp(`["']?\\b${key}["']?\\s*:\\s*("(?:\\\\.|[^"\\\\])*")`).exec(source)?.[1];
  if (!found) return "";
  try {
    return JSON.parse(found) as string;
  } catch {
    return found.slice(1, -1);
  }
}

/** The output of a call that failed (a command, a patch or an exec script), else null. */
function failure(output: unknown): string | null {
  const text = Array.isArray(output)
    ? (output as { text?: string }[]).map((part) => part?.text ?? "").join("\n")
    : typeof output === "string" ? output : "";
  if (/^(Exit code: [1-9]|Script (failed|error))/.test(text)) return text;
  if (!text.startsWith("{")) return null;
  try {
    const result = JSON.parse(text) as { output?: unknown; metadata?: { exit_code?: number } };
    return result.metadata?.exit_code ? String(result.output ?? "") : null;
  } catch {
    return null;
  }
}

function toolCall(p: Payload): { name: string; summary: string } {
  const raw = p.input ?? p.arguments;
  const source = typeof raw === "string" ? raw : JSON.stringify(raw ?? "");
  const command = quoted(source, "cmd") || quoted(source, "command");
  if (command) return { name: "Bash", summary: clip(command) };
  // The "exec" tool is a script: name what it calls.
  const called = p.name === "exec" ? /tools\.(\w+)/.exec(source)?.[1] : undefined;
  return { name: called ?? p.name ?? "", summary: clip(quoted(source, "title") || (called ? "" : source)) };
}

function diffOf(file: string, lines: DiffLine[]): ChatDiff {
  return {
    file,
    add: lines.filter((l) => l.sign === "+").length,
    del: lines.filter((l) => l.sign === "-").length,
    lines: lines.slice(0, MAX_DIFF_LINES),
  };
}

/** The +/- lines of a unified diff or a patch body. */
function signed(body: string): DiffLine[] {
  return body
    .split("\n")
    .filter((l) => /^[+-](?!\+\+ |-- )/.test(l))
    .map((l) => ({ sign: l[0] as DiffLine["sign"], text: l.slice(1) }));
}

/** One diff per file of an apply_patch text (raw, or quoted inside an exec script). */
function patchDiffs(source: string): ChatDiff[] {
  let text = source;
  const literal = /"(\*\*\* Begin Patch(?:\\.|[^"\\])*)"/.exec(source)?.[1];
  if (literal) {
    try {
      text = JSON.parse(`"${literal}"`) as string;
    } catch {
      return [];
    }
  }
  const parts = text.split(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/m);
  const out: ChatDiff[] = [];
  for (let i = 1; i < parts.length; i += 2) out.push(diffOf(parts[i]!.trim(), signed(parts[i + 1]!)));
  return out;
}

function fileChanges(changes: Record<string, Change>): ChatDiff[] {
  return Object.entries(changes).map(([file, change]) => {
    if (change.unified_diff !== undefined) return diffOf(file, signed(change.unified_diff));
    const sign = change.type === "delete" ? "-" : "+";
    const body = (change.content ?? "").replace(/\n$/, "");
    return diffOf(file, body ? body.split("\n").map((text) => ({ sign, text })) : []);
  });
}

/** The steps of an update_plan call, as arguments or inside an exec script. */
function planTodos(source: string): ChatTodo[] {
  const pair = /["']?step["']?\s*:\s*("(?:\\.|[^"\\])*")\s*,\s*["']?status["']?\s*:\s*["'](\w+)["']/g;
  return [...source.matchAll(pair)].map((m, i) => ({
    id: String(i + 1),
    text: quoted(`step:${m[1]}`, "step"),
    status: m[2] === "completed" || m[2] === "in_progress" ? m[2] : "pending",
  }));
}

export function readCodexTranscript(jsonl: string, limit = MAX_ITEMS): { items: ChatItem[]; todos: ChatTodo[]; more: boolean } {
  const items: ChatItem[] = [];
  const running = new Map<string, Tool>();
  let todos: ChatTodo[] = [];
  /** Patch calls with no result yet: a FileChange record replaces their diffs. */
  const patching = new Map<string, Tool[]>();
  for (const [n, line] of jsonl.split("\n").entries()) {
    if (!line.startsWith("{")) continue;
    let row: { timestamp?: string; ordinal?: number; type?: string; payload?: Payload };
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const p = row.payload;
    if (!p) continue;
    // Stable while the file's tail moves: line numbers are not.
    const id = `codex:${row.ordinal ?? row.timestamp ?? n}`;
    if (row.type === "event_msg") {
      if (p.type === "turn_aborted") items.push({ id, kind: "interrupted" });
      if (p.type === "item_completed" && p.item?.type === "FileChange" && p.item.changes && p.item.status !== "failed") {
        for (const tool of [...patching.values()].flat()) items.splice(items.indexOf(tool), 1);
        patching.clear();
        for (const [at, diff] of fileChanges(p.item.changes).entries()) {
          items.push({ id: `${id}:${at}`, kind: "tool", name: "Edit", summary: clip(diff.file), done: true, diff });
        }
      }
      continue;
    }
    if (row.type !== "response_item") continue;
    if (p.type === "message" && (p.role === "user" || p.role === "assistant")) {
      const text = messageText(p.content);
      if (text) items.push({ id, at: row.timestamp, kind: p.role, text });
    } else if (p.type === "function_call" || p.type === "custom_tool_call") {
      const raw = p.input ?? p.arguments;
      const source = typeof raw === "string" ? raw : JSON.stringify(raw ?? "");
      if (/\bupdate_plan\b/.test(`${p.name} ${source}`)) {
        const plan = planTodos(source);
        if (plan.length) {
          todos = plan;
          continue;
        }
      }
      const diffs = source.includes("*** Begin Patch") ? patchDiffs(source) : [];
      if (diffs.length) {
        const tools = diffs.map((diff, at): Tool => (
          { id: `${id}:${at}`, kind: "tool", name: "Edit", summary: clip(diff.file), done: false, diff }
        ));
        patching.set(p.call_id ?? id, tools);
        items.push(...tools);
        continue;
      }
      const tool: Tool = { id, kind: "tool", ...toolCall(p), done: false };
      if (p.call_id) running.set(p.call_id, tool);
      items.push(tool);
    } else if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
      const tool = running.get(p.call_id ?? "");
      const failed = failure(p.output);
      for (const called of [...(tool ? [tool] : []), ...(patching.get(p.call_id ?? "") ?? [])]) {
        called.done = true;
        if (failed !== null) failTool(called, failed);
      }
      patching.delete(p.call_id ?? "");
    } else if (p.type === "web_search_call") {
      items.push({ id, kind: "tool", name: "WebSearch", summary: clip(p.action?.query ?? ""), done: true });
    }
  }
  return { items: items.slice(-limit), todos, more: items.length > limit };
}
