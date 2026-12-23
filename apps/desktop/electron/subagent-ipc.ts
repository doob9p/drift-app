/**
 * "+ 서브" sub-agent IPC: zero-token parent context and child result helpers
 * (local transcript tails + `git diff --stat`), paired with the renderer's
 * subagent flow and the existing handoff:save / handoff:deliver channels.
 */
import type { IpcMain } from "electron";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import type { ClaudeSessionRecord } from "./claude-host";
import { findClaudeTranscriptPath } from "./claude-projects";
import { condenseTranscriptTail } from "./handoff";

type SubagentDeps = {
  listClaudeSessions: () => ClaudeSessionRecord[];
};

function gitOut(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", cwd, ...args],
      { windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (err, out) => resolve(err ? null : String(out ?? ""))
    );
  });
}

/** Working-tree diff summary for a child card (staged + unstaged vs HEAD, plus untracked). */
export async function readDiffStat(cwd: string): Promise<string> {
  let stat = await gitOut(cwd, ["diff", "--stat", "--no-color", "HEAD"]);
  if (stat == null) stat = await gitOut(cwd, ["diff", "--stat", "--no-color"]);
  const untracked = await gitOut(cwd, ["ls-files", "--others", "--exclude-standard"]);
  const parts: string[] = [];
  if (stat?.trim()) parts.push(stat.trim());
  if (untracked?.trim()) {
    const names = untracked
      .trim()
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 30);
    if (names.length) parts.push(`새 파일(untracked):\n${names.join("\n")}`);
  }
  return parts.join("\n\n");
}

export function registerSubagentIpc(ipc: IpcMain, deps: SubagentDeps): void {
  const findSession = (cardId: unknown) =>
    typeof cardId === "string"
      ? deps.listClaudeSessions().find((s) => s.cardId === cardId)
      : undefined;

  ipc.handle("subagent:parent-context", async (_e, cardId: unknown) => {
    const s = findSession(cardId);
    if (!s) return { error: "session_closed" };
    const file = findClaudeTranscriptPath(s.sessionId);
    if (!file) return { error: "no_transcript" };
    try {
      const raw = await readFile(file, "utf8");
      const brief = condenseTranscriptTail(raw, 5000);
      return brief ? { ok: true as const, brief } : { error: "no_transcript" };
    } catch {
      return { error: "no_transcript" };
    }
  });

  ipc.handle(
    "subagent:child-summary",
    async (
      _e,
      payload: { cardId?: string; includeDiff?: boolean }
    ): Promise<
      | { ok: true; summary: string; diffStat: string }
      | { error: string }
    > => {
      const s = findSession(payload?.cardId);
      if (!s) return { error: "session_closed" };
      let summary = "";
      const file = findClaudeTranscriptPath(s.sessionId);
      if (file) {
        try {
          summary = condenseTranscriptTail(await readFile(file, "utf8"), 3000);
        } catch {
          /* no transcript yet */
        }
      }
      let diffStat = "";
      if (payload?.includeDiff !== false) {
        try {
          diffStat = await readDiffStat(s.cwd);
        } catch {
          /* not a git repo */
        }
      }
      if (!summary.trim() && !diffStat.trim()) return { error: "empty" };
      return { ok: true as const, summary, diffStat };
    }
  );
}
