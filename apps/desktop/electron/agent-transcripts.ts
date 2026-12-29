/**
 * Past Codex / Gemini CLI chats for the "Past sessions" list. Both CLIs keep
 * one JSONL file per chat:
 *   Codex:  ~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl
 *           (first line `session_meta` has id + cwd; typed prompts are
 *           `response_item` messages with role "user")
 *   Gemini: ~/.gemini/tmp/<project>/chats/session-<time>-<short>.jsonl
 *           (first line has sessionId + kind; `.project_root` next to chats/
 *           holds the folder; typed prompts are `"type":"user"` lines)
 * Read-only except deleteAgentTranscript, which removes one file by id.
 */
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
  unlinkSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { isAgentSessionId, type AgentKind } from "./agent-cli";

export type AgentTranscript = {
  agent: AgentKind;
  id: string;
  cwd: string;
  title: string;
  /** Last write, epoch ms. */
  at: number;
};

const LIMIT = 150;
const HEAD_BYTES = 256 * 1024;

function codexRoot(home: string): string {
  return path.join(process.env.CODEX_HOME || path.join(home, ".codex"), "sessions");
}

function geminiTmp(home: string): string {
  return path.join(home, ".gemini", "tmp");
}

function headLines(file: string, bytes = HEAD_BYTES): string[] {
  const fd = openSync(file, "r");
  try {
    const size = statSync(file).size;
    const buf = Buffer.alloc(Math.min(bytes, size));
    readSync(fd, buf, 0, buf.length, 0);
    const lines = buf.toString("utf8").split("\n");
    // The last piece may be cut mid-line when the file is bigger than `bytes`.
    return size > bytes ? lines.slice(0, -1) : lines;
  } finally {
    closeSync(fd);
  }
}

function parse(line: string): Record<string, unknown> | null {
  if (!line) return null;
  try {
    const v = JSON.parse(line);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A prompt the user typed (not injected context), trimmed for a title. */
export function promptTitle(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const s = text.trim();
  if (!s || s.startsWith("<") || s.startsWith("# AGENTS.md")) return null;
  return s.replace(/\s+/g, " ").slice(0, 120);
}

function firstText(content: unknown): string | null {
  if (typeof content === "string") return promptTitle(content);
  if (!Array.isArray(content)) return null;
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const title = promptTitle((part as { text?: unknown }).text);
    if (title) return title;
  }
  return null;
}

/** id, cwd and first typed prompt of a Codex rollout (null if never prompted). */
export function parseCodexHead(lines: string[]): { id: string; cwd: string; title: string } | null {
  let id = "";
  let cwd = "";
  for (const line of lines) {
    const j = parse(line);
    if (!j) continue;
    const p = (j.payload ?? {}) as Record<string, unknown>;
    if (j.type === "session_meta") {
      id = String(p.id ?? p.session_id ?? "");
      cwd = typeof p.cwd === "string" ? p.cwd : "";
      continue;
    }
    if (j.type === "response_item" && p.type === "message" && p.role === "user") {
      const title = firstText(p.content);
      if (title) return isAgentSessionId(id) ? { id, cwd, title } : null;
    }
  }
  return null;
}

/** sessionId and first typed prompt of a Gemini chat (null if never prompted or a sub-agent). */
export function parseGeminiHead(lines: string[]): { id: string; title: string } | null {
  const head = parse(lines[0] ?? "");
  if (!head) return null;
  const id = String(head.sessionId ?? "");
  if (!isAgentSessionId(id)) return null;
  if (head.kind !== undefined && head.kind !== "main") return null;
  for (const line of lines.slice(1)) {
    const j = parse(line);
    if (!j || j.type !== "user") continue;
    const title = firstText(j.content);
    if (title) return { id, title };
  }
  return null;
}

type FileAt = { file: string; at: number };

function newestFiles(files: string[]): FileAt[] {
  const out: FileAt[] = [];
  for (const file of files) {
    try {
      out.push({ file, at: statSync(file).mtimeMs });
    } catch {
      /* gone */
    }
  }
  return out.sort((a, b) => b.at - a.at).slice(0, LIMIT);
}

function list(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function codexFiles(home: string): string[] {
  const root = codexRoot(home);
  const out: string[] = [];
  for (const y of list(root))
    for (const m of list(path.join(root, y)))
      for (const d of list(path.join(root, y, m)))
        for (const f of list(path.join(root, y, m, d)))
          if (f.startsWith("rollout-") && f.endsWith(".jsonl")) out.push(path.join(root, y, m, d, f));
  return out;
}

function geminiFiles(home: string): string[] {
  const root = geminiTmp(home);
  const out: string[] = [];
  for (const project of list(root)) {
    const chats = path.join(root, project, "chats");
    for (const f of list(chats))
      if (f.startsWith("session-") && f.endsWith(".jsonl")) out.push(path.join(chats, f));
  }
  return out;
}

function geminiProjectRoot(chatFile: string): string {
  try {
    return readFileSync(path.join(path.dirname(path.dirname(chatFile)), ".project_root"), "utf8").trim();
  } catch {
    return "";
  }
}

export function listCodexTranscripts(home = os.homedir()): AgentTranscript[] {
  const out: AgentTranscript[] = [];
  for (const { file, at } of newestFiles(codexFiles(home))) {
    try {
      const head = parseCodexHead(headLines(file));
      if (head) out.push({ agent: "codex", ...head, at });
    } catch {
      /* unreadable */
    }
  }
  return out;
}

export function listGeminiTranscripts(home = os.homedir()): AgentTranscript[] {
  const out: AgentTranscript[] = [];
  for (const { file, at } of newestFiles(geminiFiles(home))) {
    try {
      const head = parseGeminiHead(headLines(file));
      if (head) out.push({ agent: "gemini", ...head, cwd: geminiProjectRoot(file), at });
    } catch {
      /* unreadable */
    }
  }
  return out;
}

/** A hook's `transcript_path`, only if it is a chat file in the CLI's own folder. */
export function agentChatFile(agent: AgentKind, file: unknown, home = os.homedir()): string | null {
  if (typeof file !== "string" || !file.endsWith(".jsonl")) return null;
  const root = agent === "codex" ? codexRoot(home) : geminiTmp(home);
  const full = path.resolve(file);
  return full.startsWith(path.resolve(root) + path.sep) ? full : null;
}

/** The chat file for an id, found by listing (never a path from the caller). */
export function findAgentTranscript(agent: AgentKind, id: string, home = os.homedir()): string | null {
  if (!isAgentSessionId(id)) return null;
  const want = id.toLowerCase();
  if (agent === "codex") {
    return codexFiles(home).find((f) => f.toLowerCase().endsWith(`-${want}.jsonl`)) ?? null;
  }
  for (const file of geminiFiles(home)) {
    try {
      const head = parse(headLines(file, 4096)[0] ?? "");
      if (String(head?.sessionId ?? "").toLowerCase() === want) return file;
    } catch {
      /* skip */
    }
  }
  return null;
}

/** Delete one Codex / Gemini chat file. Irreversible. */
export function deleteAgentTranscript(
  agent: AgentKind,
  id: string,
  home = os.homedir()
): { ok: true; path: string } | { error: string } {
  if (!isAgentSessionId(id)) return { error: "Invalid session id" };
  const file = findAgentTranscript(agent, id, home);
  if (!file || !existsSync(file)) return { error: "Transcript not found" };
  try {
    unlinkSync(file);
    return { ok: true, path: file };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
