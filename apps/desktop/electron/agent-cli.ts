import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { isGeminiModel } from "../src/shared/gemini-models";

/**
 * Codex CLI and Gemini CLI cards. They run as `kind: "claude"` board cards with
 * an `agent` field, so status badges, notifications, the verify gate and restore
 * work the same way. Only the command line and the hook wiring differ.
 *
 * Both CLIs run command hooks (JSON on stdin). Every card uses the SAME hook
 * command — a relay script that reads DRIFT_HOOK_PORT / DRIFT_CARD_ID from the
 * environment the card's PTY sets. Outside a Drift card it does nothing.
 * Keeping the command identical matters for Codex: it asks the user to trust a
 * hook once, by its content.
 */

export type AgentKind = "codex" | "gemini";

export const AGENT_KINDS: readonly AgentKind[] = ["codex", "gemini"];

export function isAgentKind(v: unknown): v is AgentKind {
  return v === "codex" || v === "gemini";
}

/** Shown in the card header / toasts. */
export const AGENT_LABEL: Record<AgentKind, string> = {
  codex: "Codex",
  gemini: "Gemini",
};

export const AGENT_INSTALL_HINT: Record<AgentKind, string> = {
  codex: "npm install -g @openai/codex",
  gemini: "npm install -g @google/gemini-cli",
};

/** Hook events each CLI reports to Drift (all map through mapHookToStatus). */
export const CODEX_HOOK_EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PermissionRequest",
  "Stop",
] as const;

export const GEMINI_HOOK_EVENTS = [
  "SessionStart",
  "BeforeAgent",
  "BeforeTool",
  "Notification",
  "AfterAgent",
  "SessionEnd",
] as const;

/** Marker that identifies Drift's own entries in ~/.gemini/settings.json. */
export const DRIFT_HOOK_MARKER = "drift-agent-hook";

/**
 * Relay run by the CLI for every hook: forwards stdin to Drift's local hook
 * server. Prints "{}" first (Gemini reads hook stdout as JSON) and always exits
 * 0 so a closed Drift never blocks the agent.
 */
export const AGENT_HOOK_RELAY_SOURCE = `/* ${DRIFT_HOOK_MARKER}: forwards Codex/Gemini hook payloads to Drift. */
const http = require("node:http");
process.stdout.write("{}\\n");
const port = process.env.DRIFT_HOOK_PORT;
const card = process.env.DRIFT_CARD_ID;
if (!port || !card) process.exit(0);
let body = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => { body += c; });
process.stdin.on("end", () => {
  if (!body.trim()) process.exit(0);
  const req = http.request({
    host: "127.0.0.1", port, method: "POST",
    path: "/hook/" + encodeURIComponent(card),
    headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
    timeout: 1500,
  }, (res) => { res.resume(); res.on("end", () => process.exit(0)); });
  req.on("error", () => process.exit(0));
  req.on("timeout", () => { req.destroy(); process.exit(0); });
  req.end(body);
});
setTimeout(() => process.exit(0), 3000).unref();
`;

export function quoteForShell(p: string): string {
  if (process.platform === "win32") return `'${p.replace(/'/g, "''")}'`;
  return `'${p.replace(/'/g, `'\\''`)}'`;
}

/**
 * Shell script in Drift's data folder that runs a script with the running
 * Drift's own Node (Electron as Node). Rewritten whenever an agent card opens,
 * so it always points at the Drift that is running.
 *
 * Hooks and the MCP server start through it instead of naming the Electron
 * binary themselves: Codex trusts a hook by a hash of its command, one slot per
 * event, and the dev build (node_modules/…/Electron) and the installed app
 * (/Applications/Drift.app/…) share the data folder. With the binary in the
 * command, trusting one build untrusted the other and every Codex card stopped
 * at "Hooks need review" (skipping it left the card without status hooks).
 */
export function agentNodeLauncherSource(execPath: string): string {
  return `#!/bin/sh\n# ${DRIFT_HOOK_MARKER}: runs a Drift script with Drift's own Node. Rewritten by Drift.\nELECTRON_RUN_AS_NODE=1 exec ${quoteForShell(execPath)} "$@"\n`;
}

/**
 * The single hook command shared by every card and every Drift build. No
 * per-card values and no Electron path in it, so its content (and Codex's trust
 * hash) stays the same across cards, launches, dev and installed builds.
 */
export function agentHookCommand(launcherPath: string, relayPath: string): string {
  return `/bin/sh ${quoteForShell(launcherPath)} ${quoteForShell(relayPath)}`;
}

/** TOML basic string (for `codex -c key=value`). */
function tomlString(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * Drift's own MCP server (the same script and tools Claude cards get) as a
 * stdio server entry for Codex / Gemini. Like the hook command it holds no
 * per-card values and no Electron path: the server reads DRIFT_HOOK_PORT /
 * DRIFT_CARD_ID from the card's PTY environment and starts through the
 * launcher, so it is the same for every card and every Drift build.
 *
 * ELECTRON_RUN_AS_NODE is set inside the launcher, not in the server's env:
 * Gemini refuses that variable as an MCP env override.
 */
export type DriftMcpServer = {
  command: string;
  args: string[];
  /** Variables the CLI passes through from its own environment. */
  passEnv: readonly string[];
};

export const DRIFT_MCP_ENV = ["DRIFT_HOOK_PORT", "DRIFT_CARD_ID"] as const;

export function driftMcpServer(launcherPath: string, scriptPath: string): DriftMcpServer {
  return {
    command: "/bin/sh",
    args: [launcherPath, scriptPath],
    passEnv: DRIFT_MCP_ENV,
  };
}

/** `-c mcp_servers.drift={…}` value for Codex (inline TOML table). */
function codexMcpValue(server: DriftMcpServer): string {
  const list = (xs: readonly string[]) => `[${xs.map(tomlString).join(",")}]`;
  return `mcp_servers.drift={command=${tomlString(server.command)},args=${list(server.args)},env_vars=${list(server.passEnv)}}`;
}

/** `description` that marks the `drift` MCP entry in ~/.gemini/settings.json as Drift's own. */
export const DRIFT_MCP_MARKER = "drift-agent-mcp: Drift board (other agent sessions, web cards, PDFs, Flows)";

/**
 * ~/.gemini/settings.json with Drift's MCP server added (null when it is
 * already there, or when a `drift` server the user made is in the way).
 * Gemini has no per-launch MCP flag and only reads root-owned system files,
 * so the entry lives in user settings next to Drift's hooks. It carries no
 * per-card values: Gemini expands $VAR from the card's PTY. Outside a Drift
 * card the variables are empty and the server lists no tools.
 */
export function mergeGeminiMcp(
  settings: Record<string, unknown>,
  server: DriftMcpServer
): Record<string, unknown> | null {
  const prev = settings.mcpServers;
  const servers =
    prev && typeof prev === "object" && !Array.isArray(prev)
      ? (prev as Record<string, unknown>)
      : {};
  const entry = {
    command: server.command,
    args: server.args,
    env: Object.fromEntries(server.passEnv.map((k) => [k, `$${k}`])),
    description: DRIFT_MCP_MARKER,
  };
  const current = servers.drift as Record<string, unknown> | undefined;
  if (current && current.description !== DRIFT_MCP_MARKER) return null;
  if (current && JSON.stringify(current) === JSON.stringify(entry)) return null;
  return { ...settings, mcpServers: { ...servers, drift: entry } };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAgentSessionId(id: unknown): id is string {
  return typeof id === "string" && UUID_RE.test(id);
}

/** Session id a Codex/Gemini hook payload carries (both send `session_id`). */
export function hookSessionId(raw: unknown): string | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const id = (raw as Record<string, unknown>).session_id;
  return isAgentSessionId(id) ? id : undefined;
}

/**
 * Session id worth saving for resume: only from a hook of a turn that started
 * (prompt / tool). SessionStart and SessionEnd carry an id even when the user
 * never sent a message, and Gemini can't resume such a session.
 */
export function resumableSessionId(
  status: "idle" | "running" | "waiting" | "done" | "error",
  raw: unknown
): string | undefined {
  return status === "running" ? hookSessionId(raw) : undefined;
}

export type AgentCommandInput = {
  agent: AgentKind;
  cliPath: string;
  hookCommand: string;
  /** Resume this session when set (only ids the CLI already saved). */
  resumeId?: string;
  initialPrompt?: string;
  addDirs?: string[];
  /** Gemini only: model picked on the card (absent = the CLI's own default). */
  model?: string;
  /** Codex only: Drift MCP server added with -c (Gemini gets it from a settings file). */
  mcp?: DriftMcpServer;
};

/**
 * Claude permission rule that lets a new card read one of Drift's own folders.
 * Not --add-dir: that stops the card at a "trust this folder?" dialog whose
 * default answer quits.
 */
export function readAllowRule(dir: string): string {
  const path = dir
    .replace(/\\/g, "/")
    .replace(/^([A-Za-z]):/, (_m, drive: string) => `/${drive.toLowerCase()}`)
    .replace(/\/+$/, "");
  return `Read(/${path}/**)`;
}

/** Shell command line that starts the agent CLI in the card's PTY. */
export function buildAgentCommand(input: AgentCommandInput): string {
  const cli = quoteForShell(input.cliPath);
  const prompt = input.initialPrompt?.replace(/[\r\n]+/g, " ").trim();
  const dirs = (input.addDirs || []).filter(Boolean);
  if (input.agent === "codex") {
    const hookValue = `[{hooks=[{type="command",command=${tomlString(input.hookCommand)}}]}]`;
    const hooks = CODEX_HOOK_EVENTS.map(
      (e) => ` -c ${quoteForShell(`hooks.${e}=${hookValue}`)}`
    ).join("");
    const mcp = input.mcp ? ` -c ${quoteForShell(codexMcpValue(input.mcp))}` : "";
    const addDirs = dirs.map((d) => ` --add-dir ${quoteForShell(d)}`).join("");
    const head = input.resumeId
      ? `${cli} resume ${quoteForShell(input.resumeId)}`
      : cli;
    const promptArg = prompt ? ` ${quoteForShell(prompt)}` : "";
    return `${head}${hooks}${mcp}${addDirs}${promptArg}`;
  }
  // Gemini: hooks live in ~/.gemini/settings.json (see mergeGeminiHooks).
  const resume = input.resumeId ? ` --resume ${quoteForShell(input.resumeId)}` : "";
  const model = isGeminiModel(input.model) ? ` --model ${quoteForShell(input.model)}` : "";
  const include = dirs.length
    ? dirs.map((d) => ` --include-directories ${quoteForShell(d)}`).join("")
    : "";
  // -i runs the prompt and stays interactive (a bare positional also works,
  // but -i keeps the intent explicit).
  const promptArg = prompt ? ` -i ${quoteForShell(prompt)}` : "";
  return `${cli}${resume}${model}${include}${promptArg}`;
}

type HookEntry = { type?: string; command?: string; name?: string; timeout?: number };
type HookGroup = { matcher?: string; hooks?: HookEntry[] };

function isDriftGroup(g: unknown): boolean {
  if (!g || typeof g !== "object") return false;
  const hooks = (g as HookGroup).hooks;
  return (
    Array.isArray(hooks) &&
    hooks.some(
      (h) =>
        (h && typeof h === "object" && h.name === DRIFT_HOOK_MARKER) ||
        (typeof h?.command === "string" && h.command.includes(DRIFT_HOOK_MARKER))
    )
  );
}

/**
 * ~/.gemini/settings.json with Drift's hook added to each event. Other hooks
 * and settings are kept as they are; an older Drift entry is replaced.
 * Returns null when nothing changes (so the file is not rewritten).
 */
export function mergeGeminiHooks(
  settings: Record<string, unknown>,
  hookCommand: string
): Record<string, unknown> | null {
  const next: Record<string, unknown> = { ...settings };
  const hooks: Record<string, unknown> =
    settings.hooks && typeof settings.hooks === "object" && !Array.isArray(settings.hooks)
      ? { ...(settings.hooks as Record<string, unknown>) }
      : {};
  const entry: HookEntry = {
    type: "command",
    name: DRIFT_HOOK_MARKER,
    command: hookCommand,
    timeout: 5000,
  };
  let changed = false;
  for (const event of GEMINI_HOOK_EVENTS) {
    const groups = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
    const others = groups.filter((g) => !isDriftGroup(g));
    const mine = groups.find(isDriftGroup) as HookGroup | undefined;
    const same =
      mine?.hooks?.length === 1 &&
      mine.hooks[0]?.command === hookCommand &&
      mine.hooks[0]?.name === DRIFT_HOOK_MARKER &&
      mine.matcher === "*" &&
      groups.filter(isDriftGroup).length === 1;
    if (same) continue;
    changed = true;
    hooks[event] = [...others, { matcher: "*", hooks: [entry] }];
  }
  if (!changed) return null;
  next.hooks = hooks;
  return next;
}

/** True when Codex already wrote a rollout for this session id. */
export function hasCodexSession(sessionId: string, home = os.homedir()): boolean {
  if (!isAgentSessionId(sessionId)) return false;
  const root = path.join(process.env.CODEX_HOME || path.join(home, ".codex"), "sessions");
  try {
    if (!existsSync(root)) return false;
    const entries = readdirSync(root, { recursive: true }) as string[];
    return entries.some((p) => p.endsWith(`${sessionId}.jsonl`));
  } catch {
    return false;
  }
}

/** Candidate install paths Dock-launched Electron may not have on PATH. */
function knownAgentPaths(bin: string, home = os.homedir()): string[] {
  if (process.platform === "win32") return [];
  const out = [
    path.join(home, ".local", "bin", bin),
    "/opt/homebrew/bin/" + bin,
    "/usr/local/bin/" + bin,
  ];
  const nvmDir = process.env.NVM_DIR || path.join(home, ".nvm");
  out.push(path.join(nvmDir, "current", "bin", bin));
  try {
    const versionsRoot = path.join(nvmDir, "versions", "node");
    if (existsSync(versionsRoot)) {
      const versions = readdirSync(versionsRoot).sort((a, b) =>
        b.localeCompare(a, undefined, { numeric: true })
      );
      for (const ver of versions.slice(0, 3)) out.push(path.join(versionsRoot, ver, "bin", bin));
    }
  } catch {
    /* ignore */
  }
  return out;
}

export type AgentCliDetect =
  | { ok: true; path: string }
  | { ok: false; error: string; install: string };

const detectCache = new Map<AgentKind, AgentCliDetect>();

/**
 * Find `codex` / `gemini`: well-known installs first, then `which` with the
 * login-shell env. A hit is cached; a miss is retried next time (the user may
 * install it while Drift is open).
 */
export function detectAgentCli(agent: AgentKind, env: NodeJS.ProcessEnv): AgentCliDetect {
  const hit = detectCache.get(agent);
  if (hit) return hit;
  for (const p of knownAgentPaths(agent)) {
    if (existsSync(p)) {
      const found = { ok: true as const, path: p };
      detectCache.set(agent, found);
      return found;
    }
  }
  try {
    const which = process.platform === "win32" ? "where" : "which";
    const out = execFileSync(which, [agent], { encoding: "utf8", timeout: 5000, env })
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (out && existsSync(out)) {
      const found = { ok: true as const, path: out };
      detectCache.set(agent, found);
      return found;
    }
  } catch {
    /* not found */
  }
  return {
    ok: false,
    error: `${AGENT_LABEL[agent]} CLI (\`${agent}\`) was not found. Install with: ${AGENT_INSTALL_HINT[agent]}`,
    install: AGENT_INSTALL_HINT[agent],
  };
}
