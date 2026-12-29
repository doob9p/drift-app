/** Reads the tail of a card's Claude Code / Codex / Gemini transcript for the chat view. */
import { open, stat } from "node:fs/promises";
import { readClaudeTranscript, type ChatSnapshot } from "../src/shared/claude-chat-core";
import { readCodexTranscript } from "../src/shared/codex-chat-core";
import { readGeminiTranscript } from "../src/shared/gemini-chat-core";
import type { AgentKind } from "./agent-cli";
import { agentChatFile, findAgentTranscript } from "./agent-transcripts";
import { findClaudeTranscriptPath } from "./claude-projects";

/** How much chat is parsed, counted after attachments are emptied. */
const TAIL_CHARS = 2 * 1024 * 1024;
/** How far back a first read goes: pictures and PDF pages make a transcript huge. */
const SCAN_BYTES = 64 * 1024 * 1024;

type Tail = { offset: number; mark: Buffer; text: string };
/** What was already read of each transcript, so that only new lines are read. */
const tails = new Map<string, Tail>();

/** Attached pictures and documents are base64 in the row; the chat never draws them from there. */
const slim = (text: string) => text.replace(/"(data|base64)":"[A-Za-z0-9+/=]{1024,}"/g, '"$1":""');

/** Keeps whole lines from the end. */
function lastLines(text: string): string {
  if (text.length <= TAIL_CHARS) return text;
  const cut = text.indexOf("\n", text.length - TAIL_CHARS - 1);
  return text.slice(cut + 1);
}

/** The end of a transcript with its attachments emptied. */
export async function readTail(file: string, size: number): Promise<string> {
  const handle = await open(file, "r");
  try {
    const read = async (from: number, to: number) => {
      const buf = Buffer.alloc(to - from);
      const { bytesRead } = await handle.read(buf, 0, buf.length, from);
      return buf.subarray(0, bytesRead);
    };
    let had = tails.get(file);
    // A file that was rewritten rather than appended to is read again.
    if (had && (had.offset > size || !(await read(had.offset - had.mark.length, had.offset)).equals(had.mark))) {
      had = undefined;
    }
    const from = had?.offset ?? Math.max(0, size - SCAN_BYTES);
    const buf = await read(from, size);
    // A line still being written is read again next time.
    const end = buf.lastIndexOf(10) + 1;
    // A cut first line fails to parse and is skipped.
    const text = lastLines((had?.text ?? "") + slim(buf.toString("utf8", 0, end)));
    if (end) {
      const mark = Buffer.from(buf.subarray(Math.max(0, end - 64), end));
      tails.set(file, { offset: from + end, mark, text });
    }
    return text + slim(buf.toString("utf8", end));
  } finally {
    await handle.close();
  }
}

/** Finding a Codex / Gemini chat walks every session folder: once per id is enough. */
const agentPaths = new Map<string, string>();

function agentPath(agent: AgentKind, sessionId: string): string | null {
  const known = agentPaths.get(sessionId) ?? findAgentTranscript(agent, sessionId);
  if (known) agentPaths.set(sessionId, known);
  return known;
}

/**
 * The chat file each Codex / Gemini card's hooks name. It beats the session id:
 * after a cancel, Gemini reports a new id but keeps writing the same file.
 */
const hookFiles = new Map<string, string>();

export function noteAgentChatFile(cardId: string, agent: AgentKind, raw: unknown): void {
  const file = agentChatFile(agent, (raw as { transcript_path?: unknown } | undefined)?.transcript_path);
  if (file) hookFiles.set(cardId, file);
}

/** null: nothing to show yet, or unchanged since `rev`. */
export async function readClaudeChat(sessionId: string, rev: string, agent?: AgentKind, cardId = ""): Promise<ChatSnapshot | null> {
  const file = agent ? (hookFiles.get(cardId) ?? agentPath(agent, sessionId)) : findClaudeTranscriptPath(sessionId);
  if (!file) return null;
  try {
    const info = await stat(file);
    const next = `${file}:${info.mtimeMs}:${info.size}`;
    if (next === rev) return null;
    const read =
      agent === "codex" ? readCodexTranscript : agent === "gemini" ? readGeminiTranscript : readClaudeTranscript;
    return { rev: next, ...read(await readTail(file, info.size)) };
  } catch {
    return null;
  }
}
