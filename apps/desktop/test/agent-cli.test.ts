import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DRIFT_HOOK_MARKER,
  GEMINI_HOOK_EVENTS,
  agentHookCommand,
  agentNodeLauncherSource,
  buildAgentCommand,
  readAllowRule,
  driftMcpServer,
  DRIFT_MCP_MARKER,
  mergeGeminiMcp,
  hasCodexSession,
  hookSessionId,
  mergeGeminiHooks,
  resumableSessionId,
} from "../electron/agent-cli";
import { isStrayHookAfterStop, mapAgentHookToStatus, mapHookToStatus } from "../electron/claude-hooks";

const SID = "01a2a0cb-f88f-7361-8c7d-46479b226c1d";
const HOOK = agentHookCommand("/data/drift-node.sh", "/data/drift-agent-hook.cjs");

describe("agentHookCommand", () => {
  it("has no per-card values and no Electron path, so every card and build shares one trusted hook", () => {
    expect(HOOK).toBe(`/bin/sh '/data/drift-node.sh' '/data/drift-agent-hook.cjs'`);
    expect(HOOK).not.toContain("Electron");
  });

  it("the launcher runs the given script with the running Drift as Node", () => {
    const src = agentNodeLauncherSource("/Applications/Drift.app/Contents/MacOS/Drift");
    expect(src.startsWith("#!/bin/sh\n")).toBe(true);
    expect(src).toContain(`ELECTRON_RUN_AS_NODE=1 exec '/Applications/Drift.app/Contents/MacOS/Drift' "$@"`);
  });
});

describe("buildAgentCommand", () => {
  it("codex: hooks via -c for each event, prompt last", () => {
    const cmd = buildAgentCommand({
      agent: "codex",
      cliPath: "/bin/codex",
      hookCommand: HOOK,
      initialPrompt: "fix the\nbug",
      addDirs: ["/x"],
    });
    expect(cmd.startsWith("'/bin/codex' -c ")).toBe(true);
    for (const e of ["SessionStart", "UserPromptSubmit", "PreToolUse", "PermissionRequest", "Stop"]) {
      expect(cmd).toContain(`hooks.${e}=[{hooks=[{type="command",command=`);
    }
    expect(cmd).toContain(`--add-dir '/x'`);
    expect(cmd.endsWith(`'fix the bug'`)).toBe(true);
  });

  it("codex: resume uses the subcommand and keeps the hooks", () => {
    const cmd = buildAgentCommand({
      agent: "codex",
      cliPath: "/bin/codex",
      hookCommand: HOOK,
      resumeId: SID,
    });
    expect(cmd.startsWith(`'/bin/codex' resume '${SID}' -c `)).toBe(true);
  });

  it("codex: hook command quotes survive TOML and the shell", () => {
    const cmd = buildAgentCommand({ agent: "codex", cliPath: "codex", hookCommand: HOOK });
    // Inner single quotes are escaped as '' in PowerShell and '\\'' in POSIX shells.
    const quote = process.platform === "win32" ? "''" : `'\\''`;
    expect(cmd).toContain(`command="/bin/sh ${quote}/data/drift-node.sh${quote} ${quote}/data/drift-agent-hook.cjs${quote}"`);
  });

  it("gemini: resume, extra dirs and an interactive first prompt", () => {
    expect(
      buildAgentCommand({
        agent: "gemini",
        cliPath: "/bin/gemini",
        hookCommand: HOOK,
        initialPrompt: "hi",
        addDirs: ["/a"],
      })
    ).toBe(`'/bin/gemini' --include-directories '/a' -i 'hi'`);
    expect(
      buildAgentCommand({ agent: "gemini", cliPath: "/bin/gemini", hookCommand: HOOK, resumeId: SID })
    ).toBe(`'/bin/gemini' --resume '${SID}'`);
  });
});

describe("mergeGeminiHooks", () => {
  it("adds Drift's hook to every event and keeps other hooks", () => {
    const other = { hooks: [{ type: "command", command: "orca-hook.sh" }] };
    const merged = mergeGeminiHooks(
      { mcpServers: { a: {} }, hooks: { BeforeAgent: [other] } },
      HOOK
    )!;
    expect(merged.mcpServers).toEqual({ a: {} });
    const hooks = merged.hooks as Record<string, unknown[]>;
    for (const e of GEMINI_HOOK_EVENTS) {
      expect(JSON.stringify(hooks[e])).toContain(DRIFT_HOOK_MARKER);
    }
    expect(hooks.BeforeAgent[0]).toEqual(other);
    expect(hooks.BeforeAgent).toHaveLength(2);
  });

  it("is idempotent and replaces an older Drift entry", () => {
    const once = mergeGeminiHooks({}, HOOK)!;
    expect(mergeGeminiHooks(once, HOOK)).toBeNull();
    const moved = mergeGeminiHooks(once, agentHookCommand("/new-data/drift-node.sh", "/data/drift-agent-hook.cjs"))!;
    const groups = (moved.hooks as Record<string, unknown[]>).AfterAgent;
    expect(groups).toHaveLength(1);
    expect(JSON.stringify(groups)).toContain("/new-data/drift-node.sh");
  });
});

describe("hookSessionId", () => {
  it("reads session_id only when it is a UUID", () => {
    expect(hookSessionId({ session_id: SID })).toBe(SID);
    expect(hookSessionId({ session_id: "nope" })).toBeUndefined();
    expect(hookSessionId("text")).toBeUndefined();
  });
});

describe("resumableSessionId", () => {
  it("saves the id only once a turn has started", () => {
    expect(resumableSessionId("running", { session_id: SID })).toBe(SID);
    // Seen in the app: quitting Gemini before any message sends SessionEnd with an id.
    expect(resumableSessionId("done", { session_id: SID })).toBeUndefined();
    expect(resumableSessionId("idle", { session_id: SID })).toBeUndefined();
  });
});

describe("hasCodexSession", () => {
  it("finds a rollout file by id under sessions/<y>/<m>/<d>", () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "drift-codex-"));
    const day = path.join(home, ".codex", "sessions", "2026", "12", "23");
    mkdirSync(day, { recursive: true });
    writeFileSync(path.join(day, `rollout-2026-12-23T11-47-32-${SID}.jsonl`), "{}");
    const prev = process.env.CODEX_HOME;
    delete process.env.CODEX_HOME;
    try {
      expect(hasCodexSession(SID, home)).toBe(true);
      expect(hasCodexSession("01a2a0cb-0000-7361-8c7d-46479b226c1d", home)).toBe(false);
    } finally {
      if (prev !== undefined) process.env.CODEX_HOME = prev;
    }
  });
});

describe("agent hook statuses", () => {
  it("SessionStart means ready for Codex / Gemini, not working", () => {
    expect(mapAgentHookToStatus("SessionStart")).toBe("idle");
    expect(mapHookToStatus("SessionStart")).toBe("running");
  });
  it.each([
    ["UserPromptSubmit", "running"],
    ["PermissionRequest", "waiting"],
    ["Stop", "done"],
    ["BeforeAgent", "running"],
    ["BeforeTool", "running"],
    ["Notification", "waiting"],
    ["AfterAgent", "done"],
    ["SessionEnd", "done"],
  ] as const)("%s → %s", (event, status) => {
    expect(mapAgentHookToStatus(event)).toBe(status);
  });
  it("a new Gemini turn after done is not a stray hook", () => {
    expect(isStrayHookAfterStop("done", "running", "BeforeAgent")).toBe(false);
    expect(isStrayHookAfterStop("done", "running", "BeforeTool")).toBe(false);
  });
});

describe("Drift MCP for Codex / Gemini cards", () => {
  const server = driftMcpServer("/data/drift-node.sh", "/data/claude-mcp-sessions.cjs");

  it("has no per-card values: port and card id come from the PTY env", () => {
    expect(server).toEqual({
      command: "/bin/sh",
      args: ["/data/drift-node.sh", "/data/claude-mcp-sessions.cjs"],
      passEnv: ["DRIFT_HOOK_PORT", "DRIFT_CARD_ID"],
    });
  });

  it("codex: adds the server with -c before the prompt", () => {
    const cmd = buildAgentCommand({
      agent: "codex",
      cliPath: "/bin/codex",
      hookCommand: HOOK,
      initialPrompt: "hi",
      mcp: server,
    });
    expect(cmd).toContain(
      `-c 'mcp_servers.drift={command="/bin/sh",args=["/data/drift-node.sh","/data/claude-mcp-sessions.cjs"],env_vars=["DRIFT_HOOK_PORT","DRIFT_CARD_ID"]}'`
    );
    expect(cmd.endsWith(`'hi'`)).toBe(true);
  });

  it("gemini: the command line does not carry the server", () => {
    const cmd = buildAgentCommand({ agent: "gemini", cliPath: "/bin/gemini", hookCommand: HOOK, mcp: server });
    expect(cmd).not.toContain("mcp");
  });

  it("gemini: adds the server to settings, keeping the user's servers", () => {
    const out = mergeGeminiMcp({ ui: { theme: "x" }, mcpServers: { other: { command: "o" } } }, server)!;
    expect(out.ui).toEqual({ theme: "x" });
    const servers = out.mcpServers as Record<string, Record<string, unknown>>;
    expect(servers.other).toEqual({ command: "o" });
    expect(servers.drift).toEqual({
      command: "/bin/sh",
      args: ["/data/drift-node.sh", "/data/claude-mcp-sessions.cjs"],
      env: { DRIFT_HOOK_PORT: "$DRIFT_HOOK_PORT", DRIFT_CARD_ID: "$DRIFT_CARD_ID" },
      description: DRIFT_MCP_MARKER,
    });
    // Second launch: nothing to write.
    expect(mergeGeminiMcp(out, server)).toBeNull();
  });

  it("gemini: leaves a drift server the user made alone", () => {
    expect(mergeGeminiMcp({ mcpServers: { drift: { command: "mine" } } }, server)).toBeNull();
  });

  it("gemini: updates Drift's own entry when its data folder moved", () => {
    const old = mergeGeminiMcp({}, driftMcpServer("/old-data/drift-node.sh", "/data/s.cjs"))!;
    const out = mergeGeminiMcp(old, server)!;
    expect((out.mcpServers as Record<string, { args: string[] }>).drift.args[0]).toBe("/data/drift-node.sh");
  });
});

describe("readAllowRule", () => {
  it("allows reading a POSIX folder, spaces included", () => {
    expect(readAllowRule("/Users/a/Library/Application Support/Drift/handoffs")).toBe(
      "Read(//Users/a/Library/Application Support/Drift/handoffs/**)"
    );
  });

  it("writes a Windows folder the way Claude Code matches it", () => {
    expect(readAllowRule("C:\\Users\\a\\AppData\\Roaming\\Drift\\handoffs\\")).toBe(
      "Read(//c/Users/a/AppData/Roaming/Drift/handoffs/**)"
    );
  });
});
