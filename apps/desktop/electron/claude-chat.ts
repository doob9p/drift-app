/** Reads the tail of a card's Claude Code transcript for the chat view. */
import { open, stat } from "node:fs/promises";
import { readClaudeTranscript, type ChatSnapshot } from "../src/shared/claude-chat-core";
import { findClaudeTranscriptPath } from "./claude-projects";

const TAIL_BYTES = 2 * 1024 * 1024;

/** null: nothing to show yet, or unchanged since `rev`. */
export async function readClaudeChat(sessionId: string, rev: string): Promise<ChatSnapshot | null> {
  const file = findClaudeTranscriptPath(sessionId);
  if (!file) return null;
  try {
    const info = await stat(file);
    const next = `${sessionId}:${info.mtimeMs}:${info.size}`;
    if (next === rev) return null;
    const start = Math.max(0, info.size - TAIL_BYTES);
    const handle = await open(file, "r");
    try {
      const buf = Buffer.alloc(info.size - start);
      const { bytesRead } = await handle.read(buf, 0, buf.length, start);
      // A cut first line fails to parse and is skipped.
      return { rev: next, ...readClaudeTranscript(buf.toString("utf8", 0, bytesRead)) };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}
