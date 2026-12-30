import type { IpcMain } from "electron";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ClaudeSessionRecord } from "./claude-host";
import { runClaudePrint } from "./claude-print";
import { AWAITING_APPROVAL_ERROR, bracketedPaste, isAwaitingApproval, sanitizePaste } from "./inbox/paste";

/**
 * 넘기기 (card → card handoff).
 * The source card's transcript is condensed by a one-shot `claude -p` into a
 * brief, the user reviews it, and it is saved under userData/drift/handoffs/
 * before being delivered — a new card reads the file, an existing card gets
 * the brief pasted into its prompt.
 */

type HandoffDeps = {
  dataDir: () => string;
  listClaudeSessions: () => ClaudeSessionRecord[];
  writeToTab: (tabId: string, data: string) => boolean;
};

const HEAD_CHARS = 15_000;
const TAIL_CHARS = 65_000;

function findTranscript(sessionId: string): string | null {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return null;
  const root = path.join(os.homedir(), ".claude", "projects");
  try {
    for (const dir of readdirSync(root)) {
      const p = path.join(root, dir, `${sessionId}.jsonl`);
      if (existsSync(p)) return p;
    }
  } catch {
    /* no projects dir */
  }
  return null;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((b) =>
      b && typeof b === "object" && (b as { type?: unknown }).type === "text"
        ? String((b as { text?: unknown }).text ?? "")
        : ""
    )
    .filter(Boolean)
    .join("\n");
}

export type TranscriptEntry = { role: "user" | "assistant"; text: string };

/** User prompts + assistant replies only; tool calls/results and harness noise are dropped. */
export function transcriptEntries(jsonl: string): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    let row: {
      type?: string;
      isMeta?: boolean;
      isSidechain?: boolean;
      message?: { content?: unknown };
    };
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row.isMeta || row.isSidechain) continue;
    if (row.type !== "user" && row.type !== "assistant") continue;
    let text = textOf(row.message?.content).trim();
    if (!text) continue;
    if (row.type === "user") {
      text = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
      if (!text || /^<(command-|local-command|bash-|task-notification)/.test(text)) continue;
    }
    entries.push({ role: row.type, text });
  }
  return entries;
}

export function condenseTranscript(jsonl: string): string {
  const parts = transcriptEntries(jsonl).map(
    (e) => `${e.role === "user" ? "[사용자]" : "[Claude]"}\n${e.text}`
  );
  const all = parts.join("\n\n");
  if (all.length <= HEAD_CHARS + TAIL_CHARS) return all;
  return `${all.slice(0, HEAD_CHARS)}\n\n[… 중간 생략 …]\n\n${all.slice(-TAIL_CHARS)}`;
}

/**
 * Zero-token context tail for sub-agent briefs and child result summaries:
 * the newest messages that fit in `maxChars`, in chronological order.
 */
export function condenseTranscriptTail(jsonl: string, maxChars = 4000): string {
  const entries = transcriptEntries(jsonl);
  const parts = entries.map(
    (e) => `${e.role === "user" ? "[사용자]" : "[Claude]"}\n${e.text}`
  );
  const picked: string[] = [];
  let chars = 0;
  for (let i = parts.length - 1; i >= 0; i--) {
    const block = parts[i]!;
    // An oversized message keeps its role label and its end: replies put the conclusion last.
    const label = block.slice(0, block.indexOf("\n") + 1);
    const clipped =
      block.length > maxChars
        ? `${label}…${block.slice(-(maxChars - label.length - 1))}`
        : block;
    if (picked.length && chars + clipped.length + 2 > maxChars) break;
    picked.unshift(clipped);
    chars += clipped.length + 2;
    if (chars >= maxChars) break;
  }
  return picked.join("\n\n").slice(0, maxChars);
}

const BRIEF_PROMPT = `아래는 Claude Code 세션의 대화 기록이다. 이 세션이 하던 작업을 다른 Claude 세션이 맥락 없이 이어받을 수 있도록 인계 브리프를 마크다운으로 써라.

형식:
# (넘길 작업 한 줄 제목)
## 목표
## 결정된 것
## 확인한 코드·파일 (경로와 핵심만)
## 진행 상황과 남은 일
## 지켜야 할 것 (사용자 선호, 제약, 하지 말 것)

규칙:
- 대화 후반에 사용자가 진행하려던 작업을 중심으로 쓴다. 이미 끝났거나 관련 없는 잡담은 뺀다.
- 기록에 있는 것만 쓰고 추측하지 않는다. 비어 있는 항목은 뺀다.
- 대화에 주로 쓰인 언어로 쓴다.
- 브리프 본문만 출력한다.

--- 대화 기록 ---
`;

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function registerHandoffIpc(ipc: IpcMain, deps: HandoffDeps): void {
  const findSession = (cardId: unknown) =>
    typeof cardId === "string"
      ? deps.listClaudeSessions().find((s) => s.cardId === cardId)
      : undefined;
  const handoffDir = () => path.join(deps.dataDir(), "handoffs");

  ipc.handle("handoff:draft", async (_e, sourceCardId: string) => {
    const s = findSession(sourceCardId);
    if (!s) return { error: "session_closed" };
    const file = findTranscript(s.sessionId);
    if (!file) return { error: "no_transcript" };
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch {
      return { error: "no_transcript" };
    }
    const convo = condenseTranscript(raw);
    if (!convo) return { error: "no_transcript" };
    const r = await runClaudePrint({
      prompt: BRIEF_PROMPT + convo,
      cwd: s.cwd,
      readOnlyTools: true,
      timeoutMs: 150_000,
    });
    return r.ok ? { ok: true, brief: r.text } : { error: r.error };
  });

  ipc.handle(
    "handoff:save",
    async (_e, input: { sourceCardId?: string; brief?: string }) => {
      const brief = String(input?.brief ?? "").trim();
      if (!brief) return { error: "empty" };
      const s = findSession(input?.sourceCardId);
      const dir = handoffDir();
      await mkdir(dir, { recursive: true });
      const file = path.join(
        dir,
        `${stamp()}-${Math.random().toString(36).slice(2, 6)}.md`
      );
      const head = s ? `<!-- from: ${s.title} · ${s.cwd} -->\n\n` : "";
      await writeFile(file, head + brief + "\n", "utf8");
      return { ok: true, path: file, dir };
    }
  );

  ipc.handle(
    "handoff:deliver",
    (_e, input: { targetCardId?: string; text?: string }) => {
      const s = findSession(input?.targetCardId);
      if (!s) return { error: "session_closed" };
      const text = sanitizePaste(String(input?.text ?? "")).trim();
      if (!text) return { error: "empty" };
      if (isAwaitingApproval(s)) return { error: AWAITING_APPROVAL_ERROR };
      if (!deps.writeToTab(s.tabId, bracketedPaste(text))) return { error: "pty_unavailable" };
      // Submit after the paste lands (same delay as inbox delivery).
      setTimeout(() => {
        const now = findSession(s.cardId);
        if (now && !isAwaitingApproval(now)) deps.writeToTab(now.tabId, "\r");
      }, 300);
      return { ok: true };
    }
  );
}
