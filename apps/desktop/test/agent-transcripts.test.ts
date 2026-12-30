import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentChatFile,
  deleteAgentTranscript,
  listCodexTranscripts,
  listGeminiTranscripts,
  parseCodexHead,
  parseGeminiHead,
} from "../electron/agent-transcripts";

const CODEX_ID = "01a2a10a-a877-7d01-ade4-2ce96cf03f3d";
const GEMINI_ID = "be4f0433-925b-4ed8-b554-a851c786f323";

const line = (o: unknown) => JSON.stringify(o);

function codexRollout(id: string, cwd: string, prompt: string | null): string {
  const lines = [
    line({ type: "session_meta", payload: { id, cwd, originator: "codex-tui" } }),
    line({ type: "response_item", payload: { type: "message", role: "developer", content: [{ type: "input_text", text: "<permissions instructions>" }] } }),
    line({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for /x\n..." }] } }),
    line({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>\n</environment_context>" }] } }),
  ];
  if (prompt) {
    lines.push(line({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: prompt }] } }));
  }
  return lines.join("\n") + "\n";
}

function geminiChat(id: string, prompt: string | null, kind = "main"): string {
  const lines = [
    line({ sessionId: id, projectHash: "abc", kind }),
    line({ id: "1", type: "user", content: [{ text: "<session_context>\nThis is the Gemini CLI." }] }),
    line({ $set: { lastUpdated: "x" } }),
  ];
  if (prompt) lines.push(line({ id: "2", type: "user", content: [{ text: prompt }] }));
  return lines.join("\n") + "\n";
}

describe("parse heads", () => {
  it("codex: skips injected context, takes the first typed prompt", () => {
    const head = parseCodexHead(codexRollout(CODEX_ID, "/w/app", "fix the\n  login bug").split("\n"));
    expect(head).toEqual({ id: CODEX_ID, cwd: "/w/app", title: "fix the login bug" });
  });

  it("codex: a chat with no typed prompt is not listed", () => {
    expect(parseCodexHead(codexRollout(CODEX_ID, "/w/app", null).split("\n"))).toBeNull();
  });

  it("gemini: skips session context, takes the first typed prompt", () => {
    expect(parseGeminiHead(geminiChat(GEMINI_ID, "README 첫 줄").split("\n"))).toEqual({
      id: GEMINI_ID,
      title: "README 첫 줄",
    });
  });

  it("gemini: empty chats and sub-agent chats are not listed", () => {
    expect(parseGeminiHead(geminiChat(GEMINI_ID, null).split("\n"))).toBeNull();
    expect(parseGeminiHead(geminiChat(GEMINI_ID, "hi", "subagent").split("\n"))).toBeNull();
  });
});

describe("list and delete on disk", () => {
  let home = "";
  let prevCodexHome: string | undefined;

  beforeEach(() => {
    home = mkdtempSync(path.join(os.tmpdir(), "drift-transcripts-"));
    prevCodexHome = process.env.CODEX_HOME;
    delete process.env.CODEX_HOME;
    const day = path.join(home, ".codex", "sessions", "2026", "12", "23");
    mkdirSync(day, { recursive: true });
    writeFileSync(path.join(day, `rollout-2026-12-23T12-56-00-${CODEX_ID}.jsonl`), codexRollout(CODEX_ID, "/w/app", "hello codex"));
    const project = path.join(home, ".gemini", "tmp", "app");
    mkdirSync(path.join(project, "chats"), { recursive: true });
    writeFileSync(path.join(project, ".project_root"), "/w/app\n");
    writeFileSync(path.join(project, "chats", "session-2026-12-23T03-39-be4f0433.jsonl"), geminiChat(GEMINI_ID, "hello gemini"));
  });

  afterEach(() => {
    if (prevCodexHome !== undefined) process.env.CODEX_HOME = prevCodexHome;
  });

  it("lists both CLIs with folder, title and agent", () => {
    expect(listCodexTranscripts(home)).toMatchObject([
      { agent: "codex", id: CODEX_ID, cwd: "/w/app", title: "hello codex" },
    ]);
    expect(listGeminiTranscripts(home)).toMatchObject([
      { agent: "gemini", id: GEMINI_ID, cwd: "/w/app", title: "hello gemini" },
    ]);
  });

  it("deletes only the file found by id", () => {
    const res = deleteAgentTranscript("gemini", GEMINI_ID, home);
    expect("ok" in res && existsSync(res.path)).toBe(false);
    expect(listGeminiTranscripts(home)).toEqual([]);
    expect(listCodexTranscripts(home)).toHaveLength(1);
    expect(deleteAgentTranscript("codex", "../../etc/passwd", home)).toEqual({ error: "Invalid session id" });
    expect(deleteAgentTranscript("codex", GEMINI_ID, home)).toEqual({ error: "Transcript not found" });
  });
});

describe("recentForFolder", async () => {
  const { recentForFolder } = await import("../src/renderer/claude-projects-rail");
  const chat = (agent: "claude" | "codex" | "gemini", id: string, cwd: string, at: number, title = `chat ${id}`) => ({
    agent,
    id,
    cwd,
    title,
    at,
    onBoard: false,
  });

  it("open cards first, then newest chats not on the board, capped", () => {
    const { items, total } = recentForFolder(
      "/w/app",
      [
        { cardId: "c1", tabId: "t1", cwd: "/w/app", title: "app", sessionId: "s2", agent: "codex", agentStatus: "running" },
        { cardId: "c2", tabId: "t2", cwd: "/w/app", title: "app", sessionId: "new" },
        { cardId: "c3", tabId: "t3", cwd: "/w/other", title: "other", sessionId: "x" },
      ],
      [
        chat("claude", "s1", "/w/app", 10),
        chat("codex", "s2", "/w/app/", 50, "fix login"),
        chat("gemini", "s3", "/w/app", 40),
        chat("claude", "s4", "/w/app", 30),
        chat("claude", "s5", "/w/other", 60),
      ],
      3
    );
    expect(total).toBe(4);
    expect(items.map((i) => i.title)).toEqual(["fix login", "", "chat s3"]);
    expect(items[0]).toMatchObject({ kind: "card", agent: "codex", status: "running" });
    expect(items[2]).toMatchObject({ kind: "chat", agent: "gemini" });
  });
});

describe("displayTitle", async () => {
  const { displayTitle } = await import("../src/renderer/claude-projects-rail");
  it("shows dropped files by name", () => {
    expect(displayTitle("file:///private/tmp/x/shot 1.png")).toBe("shot 1.png");
    expect(displayTitle("file:///private/tmp/claude-501/s/38/shot.png 이거 봐줘")).toBe("shot.png 이거 봐줘");
    expect(displayTitle("그냥 질문")).toBe("그냥 질문");
    expect(displayTitle("[Image #1] [Image #2] 폰트 크기 같은")).toBe("폰트 크기 같은");
    expect(displayTitle("[Image #1]")).toBe("[Image #1]");
  });
});

describe("recentForFolder with worktrees", async () => {
  const { recentForFolder } = await import("../src/renderer/claude-projects-rail");
  it("lists a repo's worktree chats and cards with the repo", () => {
    const { items } = recentForFolder(
      ["/w/app", "/w/app-wt"],
      [{ cardId: "c1", tabId: "t1", cwd: "/w/app-wt", title: "app-wt", sessionId: "x" }],
      [
        { agent: "claude", id: "a", cwd: "/w/app", title: "in repo", at: 2, onBoard: false },
        { agent: "codex", id: "b", cwd: "/w/app-wt", title: "in worktree", at: 3, onBoard: false },
        { agent: "claude", id: "c", cwd: "/w/other", title: "elsewhere", at: 4, onBoard: false },
      ]
    );
    expect(items.map((i) => (i.kind === "card" ? `card:${i.title}` : i.title))).toEqual([
      "card:",
      "in worktree",
      "in repo",
    ]);
  });
});

describe("agentChatFile", () => {
  it("accepts only chat files inside the CLI's folder", () => {
    const ok = path.resolve("/h/.gemini/tmp/p/chats/session-a.jsonl");
    expect(agentChatFile("gemini", ok, "/h")).toBe(ok);
    expect(agentChatFile("gemini", "/h/.gemini/tmp/../../x.jsonl", "/h")).toBeNull();
    expect(agentChatFile("gemini", "/h/.gemini/tmp/p/oauth.json", "/h")).toBeNull();
    expect(agentChatFile("gemini", undefined, "/h")).toBeNull();
  });
});
