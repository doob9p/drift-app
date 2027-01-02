import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  ipcMain,
  Menu,
  nativeImage,
  net,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  dialog,
  session,
  shell,
  systemPreferences,
  webContents,
  type MenuItemConstructorOptions,
  type NativeImage,
} from "electron";
import QRCode from "qrcode";
import path from "node:path";
import { serveMedia } from "./media-protocol.js";
import { execFile, spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
  realpath,
} from "node:fs/promises";
import {
  isSameFile,
  remoteRenameCommand,
  remoteWriteCommand,
  renameNoClobber,
  localCopyConflicts,
  downloadConflicts,
  remoteExistingCommand,
  RENAME_TARGET_EXISTS,
} from "./safe-fs";
import { createLocal, pasteLocal, remoteCreateCommand, remotePasteCommand, TARGET_EXISTS } from "./file-ops";
import { pipeline } from "node:stream/promises";
import os from "node:os";
import {
  SessionStore,
  newId,
  parseSshConfig,
  type SavedSession,
  readJsonSafe,
  writeFileAtomic,
} from "@drift/core";
import {
  createLocalPty,
  detectWindowsShells,
  localShellEnv,
  warmLoginPath,
  type LocalPtyBackend,
} from "@drift/host-local";
import {
  createSshPty,
  downloadFilesViaScp,
  setWinOpenSshDir,
  uploadFilesViaScp,
  type SshPtyBackend,
} from "@drift/host-ssh";
import type {
  AppLocale,
  AppSettings,
  BoardSizeId,
  LocalShellId,
} from "@drift/core";
import {
  createMeeting,
  deleteMeeting,
  exportMeeting,
  getMeeting,
  listMeetings,
  saveMeeting,
  saveMeetingAudio,
  type MeetingStatus,
} from "./meetings";
import {
  isRecordingActive,
  registerMeetingRecorderIpc,
  saveRecordingForQuit,
} from "./meeting-recorder";
import {
  resolveJournalMediaPath,
  watchJournal,
} from "./journal";
import {
  createJournalBackup,
  shouldRunScheduledJournalBackup,
} from "./journal-backup";
import { runClaudePrint, killClaudePrintChildren } from "./claude-print";
import { detectExternalEditors, launchExternalEditor } from "./external-editors";
import { createClaudeModelStore } from "./claude-models";
import { queryCodexModels } from "./codex-models";
import { queryGeminiModels } from "./gemini-models";
import { createModelStore } from "./model-store";
import { createAutomationsService } from "./automations";
import { registerJournalIpc } from "./journal-ipc";
import { initAutoUpdater } from "./updater";
import {
  defaultSshIdentity,
  generateSshIdentity,
  installSshPublicKey,
  listSshIdentities,
  pickSshIdentity,
  readSshPublicKey,
} from "./ssh-identity";
import {
  clearSshPassword,
  hasSshPassword,
  loadSshPassword,
  saveSshPassword,
} from "./ssh-secrets";
import { createFlowsStore } from "./flows-store";
import { encodeFlowShare, decodeFlowShare } from "./flow-share";
import { createWebAi } from "./web-ai";
import { createPdfOcr } from "./pdf-ocr";
import { isDevToolsKey, toggleDevTools, webCardMenuTemplate } from "./web-card-menu";
import { guardWebCardPermissions, type AskKind } from "./web-card-permissions";
import { guardAppWindowNavigation } from "./main-window-guard";
import { createModel3dEngine } from "./model3d-engine";
import { createModel3dHost } from "./model3d-host";
import { buildGlb, parseBuildSpec } from "./model3d-build";
import { createScreenAi } from "./screen-ai";
import { createDesktopAi } from "./desktop-ai";
import { createAppControlPolicy } from "./app-control-policy";
import { randomUUID as webAiRequestId } from "node:crypto";
import { createFlowRunner } from "./flow-runner";
import { createFlowMcp } from "./flow-mcp";
import { confirmFlowRun, describeFlowSteps } from "./flow-confirm";
import { askBoth, createFlowApprovals } from "./flow-approvals";
import { createNextStepHost } from "./next-step-host";
import type { FlowStep } from "@drift/core";
import {
  createClaudeHost,
  type ClaudeAgentStatus,
  type ClaudeHost,
  type ClaudeSessionRecord,
} from "./claude-host";
import { noteAgentChatFile, readClaudeChat } from "./claude-chat";
import { createRemoteControl, type RemoteControl } from "./remote/control";
import { capturePage } from "./remote/preview";
import { usageWindows } from "./remote/usage";
import { getJournalNote } from "./journal";
import { queryClaudeCliCommands, type ClaudeCommand } from "./claude-models";
import type { ClaudePromptAnswer } from "../src/shared/claude-prompts-core";
import { AGENT_LABEL, detectAgentCli, isAgentKind } from "./agent-cli";
import { deleteAgentTranscript, listCodexTranscripts, listGeminiTranscripts } from "./agent-transcripts";
import { readCodexUsage } from "./codex-usage";
import { parseClaudeStatus, parseCodexStatus, runStatus, type AccountStatus } from "./account-status";
import { checkMcpHealth, listMcpConfig, runMcpAuth } from "./claude-mcp";
import { notifyClaudeStatus } from "./claude-notify";
import {
  createRun as createPipelineRun,
  deleteRun as deletePipelineRun,
  exportPlan as exportPipelinePlan,
  listRuns as listPipelineRuns,
  outputInfo as pipelineOutputInfo,
  saveRun as savePipelineRun,
  type PipelineRun,
  type PipelineStageKey,
} from "./pipelines";
import {
  addWorktree,
  claudeLastUsed,
  deleteClaudeTranscript,
  forgetClaudeProject,
  listClaudeProjectFolders,
  listClaudeTranscripts,
  listLocalBranches,
  previewWorktreePath,
  removeWorktree,
  resolveGitRoot,
} from "./claude-projects";
import { readGitGraph, readGitPeek } from "./git-graph";
import {
  abortMerge,
  commitMessageOk,
  commitStaged,
  generateMessage,
  readChangeDiff,
  readChanges,
  resolveConflictFile,
  resolveConflictWithAI,
  safePaths,
  stagePaths,
  discardPaths,
  unstagePaths,
} from "./git-changes";
import { findCommitSession, readCommit, readFileDiff } from "./git-commit";
import {
  contentVersion,
  decodeText,
  encodeText,
  isTextEncoding,
  saveConflict,
} from "./text-encoding";
import { createUnsavedGuard } from "./unsaved-guard";
import { saveSheet, sheetMeta, type SheetMeta, type SheetSaveRequest } from "./sheet-file";
import type { EditorReadResult, EditorWriteOptions, EditorWriteResult } from "../src/shared/editor-file";
import { searchFiles } from "./file-search";
import { resolveIndentConfig } from "./editor-config";
import { readBranchPrs } from "./git-prs";
import { createInboxService, registerInboxIpc, type InboxService } from "./inbox/service";
import { registerHandoffIpc } from "./handoff";
import { registerSubagentIpc } from "./subagent-ipc";

// Dev builds can run beside the installed Drift without touching its board:
// DRIFT_USER_DATA=/some/dir points userData elsewhere (ignored when packaged).
if (!app.isPackaged && process.env.DRIFT_USER_DATA) {
  app.setPath("userData", path.resolve(process.env.DRIFT_USER_DATA));
}

type Backend = LocalPtyBackend | SshPtyBackend;

type Tab = {
  id: string;
  title: string;
  backend: Backend | null;
  ready: boolean;
  buffer: string[];
  lastCwd?: string;
  lastCols?: number;
  lastRows?: number;
  oscBuf?: string;
  unsub?: () => void;
  unsubExit?: () => void;
};

function stripAnsi(s: string): string {
  return s
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[PX^_][\s\S]*?\x1b\\/g, "")
    .replace(/\x1b./g, "");
}

let cwdPollTimer: NodeJS.Timeout | null = null;

let mainWindow: BrowserWindow | null = null;
/** No-op once the window is gone (macOS keeps the app running without it). */
function sendToWindow(channel: string, ...args: unknown[]): void {
  const win = mainWindow;
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  win.webContents.send(channel, ...args);
}
let sessionStore: SessionStore;
let flowsStore: ReturnType<typeof createFlowsStore>;
let flowRunner: ReturnType<typeof createFlowRunner>;
let flowMcp: ReturnType<typeof createFlowMcp> | null = null;
/** Flow confirmations a paired phone can answer too. */
const flowApprovals = createFlowApprovals({ onChange: () => remote?.changed() });
/** Suggests the next Flow under a Claude session once a turn ends. */
const nextSteps = createNextStepHost({
  dataDir: () => dataDir(),
  listFlows: () => flowsStore.list(),
  cwdOf: (cardId) => claudeSessions.get(cardId)?.cwd,
  cardIds: () => [...claudeSessions.keys()],
  send: (payload) => sendToWindow("claude:next-steps", payload),
});
const tabs = new Map<string, Tab>();
/** Open Claude board cards (for MCP list_sessions / send_to_session). */
const claudeSessions = new Map<string, ClaudeSessionRecord>();
/** tabId → cardId for Claude PTYs. */
const claudeTabToCard = new Map<string, string>();
let claudeHost: ClaudeHost | null = null;
let inboxService: InboxService | null = null;
/** Team room coordinator tools, set once the agent relay is registered. */
let automationsRendererReady = false;

/** Pending renderer replies for Claude web control (`web:ai-request`). */
const webAiPending = new Map<string, (value: unknown) => void>();
ipcMain.on("app:request-attention", () => {
  const win = mainWindow;
  if (!win || win.isDestroyed() || win.isFocused()) return;
  if (process.platform === "darwin") app.dock?.bounce("informational");
  else win.flashFrame(true);
});
ipcMain.on("app:toggle-devtools", (e, webContentsId: unknown) => {
  const app = mainWindow?.webContents;
  if (!app || e.sender !== app) return;
  if (typeof webContentsId !== "number") {
    app.toggleDevTools();
    return;
  }
  const guest = webContents.fromId(webContentsId);
  if (guest?.getType() === "webview" && guest.hostWebContents === app) toggleDevTools(guest);
});

ipcMain.on("web:ai-reply", (_e, msg: { reqId?: string; result?: unknown }) => {
  const resolve = msg?.reqId ? webAiPending.get(msg.reqId) : undefined;
  if (!resolve) return;
  webAiPending.delete(msg.reqId!);
  resolve(msg.result);
});
/** Pending renderer replies for MCP flow_run placing a Flow card on the board. */
const flowOpenPending = new Map<string, (value: { cardId: string } | { error: string }) => void>();
ipcMain.on(
  "flows:mcp-opened",
  (_e, msg: { reqId?: string; result?: { cardId: string } | { error: string } }) => {
    const resolve = msg?.reqId ? flowOpenPending.get(msg.reqId) : undefined;
    if (!resolve || !msg.result) return;
    flowOpenPending.delete(msg.reqId!);
    resolve(msg.result);
  }
);
function openFlowCardOnBoard(flowId: string): Promise<{ cardId: string } | { error: string }> {
  const win = mainWindow;
  if (!win || win.isDestroyed()) {
    return Promise.resolve({ error: "The Drift window is not open." });
  }
  const reqId = webAiRequestId();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      flowOpenPending.delete(reqId);
      resolve({ error: "Drift did not respond." });
    }, 8000);
    flowOpenPending.set(reqId, (value) => {
      clearTimeout(timer);
      resolve(value);
    });
    win.webContents.send("flows:mcp-open", { reqId, flowId });
  });
}
/** Pending renderer replies for MCP session_create placing a new Claude card. */
const sessionCreatePending = new Map<string, (value: { cardId: string } | { error: string }) => void>();
ipcMain.on(
  "claude:mcp-created",
  (_e, msg: { reqId?: string; result?: { cardId: string } | { error: string } }) => {
    const resolve = msg?.reqId ? sessionCreatePending.get(msg.reqId) : undefined;
    if (!resolve || !msg.result) return;
    sessionCreatePending.delete(msg.reqId!);
    resolve(msg.result);
  }
);
function freeSessionTitle(base: string): string {
  const taken = new Set([...claudeSessions.values()].map((s) => s.title));
  let title = base.slice(0, 60);
  for (let i = 2; taken.has(title); i++) title = `${base.slice(0, 56)} ${i}`;
  return title;
}
/** Asks the board to open a session card and waits for its id. */
function requestSessionCard(
  win: BrowserWindow,
  input: { sourceCardId: string; cwd: string; title: string; prompt: string; agent?: "codex" | "gemini" }
): Promise<{ cardId: string } | { error: string }> {
  const reqId = webAiRequestId();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      sessionCreatePending.delete(reqId);
      resolve({ error: "Drift did not respond." });
    }, 30_000);
    sessionCreatePending.set(reqId, (value) => {
      clearTimeout(timer);
      resolve(value);
    });
    win.webContents.send("claude:mcp-create", { reqId, ...input });
  });
}
/** Sessions each Claude card created this run (session_create limit). */
const sessionCreateCount = new Map<string, number>();
const SESSION_CREATE_LIMIT = 3;
async function createSessionFromMcp(
  fromCardId: string,
  body: unknown
): Promise<{ result: string } | { error: string }> {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const rawCwd = typeof b.cwd === "string" ? b.cwd.trim() : "";
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (!rawCwd) return { error: "cwd is required" };
  if ((sessionCreateCount.get(fromCardId) ?? 0) >= SESSION_CREATE_LIMIT) {
    return { error: `This session already created ${SESSION_CREATE_LIMIT} sessions. Ask the user to open more from Drift.` };
  }
  const home = os.homedir();
  const cwd = path.resolve(rawCwd === "~" ? home : rawCwd.replace(/^~(?=[\\/])/, home));
  const rel = path.relative(home, cwd);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return { error: `Folder must be inside the home folder (${home}): ${cwd}` };
  }
  const win = mainWindow;
  if (!win || win.isDestroyed()) return { error: "The Drift window is not open." };
  let made = false;
  if (existsSync(cwd)) {
    if (!statSync(cwd).isDirectory()) return { error: `Not a folder: ${cwd}` };
  } else {
    const ko = appSettings.locale === "ko";
    const from = claudeSessions.get(fromCardId)?.title ?? "Claude";
    const { response } = await dialog.showMessageBox(win, {
      type: "question",
      buttons: ko ? ["폴더 만들기", "취소"] : ["Create folder", "Cancel"],
      defaultId: 0,
      cancelId: 1,
      message: ko ? `${from} 세션이 새 폴더에서 세션을 열려고 해요` : `${from} wants to open a session in a new folder`,
      detail: cwd,
    });
    if (response !== 0) return { error: "The user declined creating the folder." };
    try {
      mkdirSync(cwd, { recursive: true });
      made = true;
    } catch (err) {
      return { error: `Could not create the folder: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
  const title = freeSessionTitle((typeof b.title === "string" && b.title.trim()) || path.basename(cwd) || "Claude");
  const opened = await requestSessionCard(win, { sourceCardId: fromCardId, cwd, title, prompt });
  if ("error" in opened) return opened;
  sessionCreateCount.set(fromCardId, (sessionCreateCount.get(fromCardId) ?? 0) + 1);
  const title2 = claudeSessions.get(opened.cardId)?.title ?? title;
  return {
    result:
      `Opened session "${title2}" in ${cwd}${made ? " (folder created)" : ""}. ` +
      (prompt
        ? "The prompt is in its input box, not sent: the user presses Enter to start it (if Claude asks whether to trust the folder, the user answers that first). "
        : "") +
      `Use send_to_session with "${title2}" to message it.`,
  };
}

const appControlPolicy = createAppControlPolicy();
const screenAi = createScreenAi(appControlPolicy);
const desktopAi = createDesktopAi({
  policy: appControlPolicy,
  // Packaged: <resources>/agent-desktop (electron-builder extraResources).
  // Dev: apps/desktop/resources/agent-desktop/<platform>-<arch> (scripts/fetch-agent-desktop.mjs).
  bundledDirs: () =>
    app.isPackaged
      ? [path.join(process.resourcesPath, "agent-desktop")]
      : [path.join(__dirname, "../resources/agent-desktop", `${process.platform}-${process.arch}`)],
  extraDirs: () => {
    const dirs = [app.getAppPath(), process.resourcesPath];
    if (process.resourcesPath) dirs.push(path.join(process.resourcesPath, "bin"));
    return dirs.filter(Boolean);
  },
});
function askRenderer(type: string, payload: unknown, timeoutMs = 8000): Promise<unknown> {
    const win = mainWindow;
    if (!win || win.isDestroyed()) {
      return Promise.resolve({ error: "The Drift window is not open." });
    }
    const reqId = webAiRequestId();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        webAiPending.delete(reqId);
        resolve({ error: "Drift did not respond." });
      }, timeoutMs);
      webAiPending.set(reqId, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
      win.webContents.send("web:ai-request", { reqId, type, payload });
    });
}
function tellRenderer(type: string, payload: unknown): void {
  sendToWindow("web:ai-request", { reqId: "", type, payload });
}
const model3dEngine = createModel3dEngine(path.join(app.getPath("userData"), "drift", "models3d"));
const model3dHost = createModel3dHost({
  engine: model3dEngine,
  build: { parseBuildSpec, buildGlb },
  ask: (payload, timeoutMs = 15_000) => askRenderer("model3d", payload, timeoutMs),
  tell: (payload) => tellRenderer("model3d", payload),
});
const webAi = createWebAi({
  ask: askRenderer,
  tell: (type, payload) => {
    sendToWindow("web:ai-request", { reqId: "", type, payload });
  },
});

let remote: RemoteControl | null = null;
/** cardId → mascot accessory, as the renderer's crew strip dresses it. */
let crewLooks: Record<string, string> = {};

/** Phone access over Tailscale. Off until the user turns it on in Settings. */
function createRemote(): RemoteControl {
  const testHost = process.env.DRIFT_REMOTE_HOST === "127.0.0.1";
  return createRemoteControl({
    dataDir,
    staticDir: path.join(__dirname, "../dist/remote"),
    sessions: () => [...claudeSessions.values()].map((s) => ({ ...s, look: crewLooks[s.cardId] })),
    locale: () => appSettings.locale,
    usage: async () => usageWindows(await loadClaudeUsageCache(), await readCodexUsage().catch(() => null)),
    capture: capturePage,
    // Locked, or two minutes without keyboard or mouse.
    away: () => powerMonitor.getSystemIdleState(120) !== "active",
    folders: async () => {
      const open = [...claudeSessions.values()].map((s) => path.resolve(s.cwd));
      const known = (await listClaudeProjectFolders(open)).map((f) => f.path);
      // Folders with a card open come first.
      return [...new Set([...open, ...known])]
        .filter((p) => existsSync(p))
        .map((p) => ({ path: p, at: open.includes(p) ? Date.now() : claudeLastUsed(p) }));
    },
    create: async (cwd, agent) => {
      const win = mainWindow;
      if (!win || win.isDestroyed()) return { error: "no_window" };
      return requestSessionCard(win, {
        sourceCardId: "",
        cwd,
        title: freeSessionTitle(path.basename(cwd) || "Claude"),
        prompt: "",
        ...(agent === "claude" ? {} : { agent }),
      });
    },
    close: async (cardId) => {
      const closed = (await askRenderer("agent-close", { cardId })) as { ok?: boolean } | null;
      return closed?.ok === true;
    },
    interrupt: (cardId) => {
      flowApprovals.stopTurn(cardId);
      tellRenderer("agent-interrupt", { cardId });
    },
    docs: {
      board: () => readJsonSafe(boardPath(), (v) => !!v && typeof v === "object"),
      note: getJournalNote,
    },
    tabSize: (tabId) => {
      const tab = tabs.get(tabId);
      return { cols: tab?.lastCols ?? 120, rows: tab?.lastRows ?? 30 };
    },
    redraw: (tabId) => {
      const tab = tabs.get(tabId);
      const { lastCols: cols, lastRows: rows } = tab ?? {};
      if (!tab?.backend || !cols || !rows || rows < 2) return;
      // A size change and back makes the TUI paint its screen again.
      tab.backend.resize(cols, rows - 1);
      setTimeout(() => tab.backend?.resize(tab.lastCols ?? cols, tab.lastRows ?? rows), 100);
    },
    write: (tabId, data) => {
      const tab = tabs.get(tabId);
      if (!tab?.backend) return false;
      tab.backend.write(data);
      return true;
    },
    chat: (s, rev, pages) =>
      readClaudeChat(claudeLiveSessions.get(s.cardId) ?? s.sessionId, rev, s.agent, s.cardId, pages),
    prompts: {
      list: () => [...(claudeHost?.prompts.list() ?? []), ...flowApprovals.list()],
      answer: (id, answer) => flowApprovals.answer(id, answer) || (claudeHost?.prompts.answer(id, answer) ?? false),
      dismissCard: (cardId) => claudeHost?.prompts.dismissCard(cardId),
    },
    flows: {
      runs: () => flowMcp?.views() ?? [],
      log: (cardId, runId, stepId) => flowMcp?.stepLog(cardId, runId, stepId) ?? null,
      stop: (cardId, runId) => flowMcp?.stop(cardId, runId) ?? false,
    },
    keepAwake: () => {
      const id = powerSaveBlocker.start("prevent-app-suspension");
      return () => powerSaveBlocker.stop(id);
    },
    onStatus: (status) => sendToWindow("remote:status", status),
    ...(testHost ? { address: () => "127.0.0.1", port: 0 } : {}),
  });
}

/** cardId → the session id its latest hook named. */
const claudeLiveSessions = new Map<string, string>();
const claudeCommandCache = new Map<string, Promise<ClaudeCommand[]>>();

function ensureClaudeHost(): ClaudeHost {
  if (claudeHost) return claudeHost;
  claudeHost = createClaudeHost({
    hooksDir: () => path.join(dataDir(), "claude-hooks"),
    userDataDir: dataDir,
    localShellKind: () =>
      process.platform === "win32" ? appSettings.localShell : undefined,
    onHook: (payload) => {
      const rec = claudeSessions.get(payload.cardId);
      const prev = rec?.status;
      if (rec) rec.status = payload.status;
      // /clear and /resume move a card to another session id.
      const session = (payload.raw as { session_id?: unknown } | null)?.session_id;
      if (!payload.agent && typeof session === "string") claudeLiveSessions.set(payload.cardId, session);
      if (payload.agent) noteAgentChatFile(payload.cardId, payload.agent, payload.raw);
      sendToWindow("claude:hook", payload);
      remote?.changed();
      nextSteps.onHook(payload);
      notifyClaudeStatus({
        win: mainWindow,
        locale: appSettings.locale,
        cardId: payload.cardId,
        title: rec?.title ?? "Claude",
        prev,
        status: payload.status,
        raw: payload.raw,
      });
    },
    onPromptOpen: (prompt) => {
      sendToWindow("claude:prompt", prompt);
      remote?.changed();
    },
    onPromptClose: (cardId, id) => {
      sendToWindow("claude:prompt-closed", { cardId, id });
      remote?.changed();
    },
    onUsage: (payload) => {
      if (payload.fiveHour || payload.sevenDay) {
        void saveClaudeUsageCache({
          fiveHour: payload.fiveHour,
          sevenDay: payload.sevenDay,
          updatedAt: payload.updatedAt,
        });
      }
      sendToWindow("claude:usage", payload);
    },
    writeToTab: (tabId, data) => {
      const tab = tabs.get(tabId);
      if (!tab?.backend) return false;
      tab.backend.write(data);
      return true;
    },
    listOtherSessions: (fromCardId) =>
      [...claudeSessions.values()].filter((s) => s.cardId !== fromCardId),
    onSessionSend: (fromCardId, toCardId) => {
      sendToWindow("board:handoff", { fromCardId, toCardId });
    },
    createSession: createSessionFromMcp,
    webTool: (fromCardId, tool, args) => {
      const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
      const hint = typeof a.pdf === "string" ? a.pdf : typeof a.card === "string" ? a.card : "";
      sendToWindow("board:ai-activity", { fromCardId, tool, hint });
      if (tool.startsWith("model3d_")) return model3dHost.handleTool(fromCardId, tool, args);
      return webAi.handleTool(fromCardId, tool, args);
    },
    screenTool: (fromCardId, tool, args) => screenAi.handleTool(fromCardId, tool, args),
    desktopTool: (fromCardId, tool, args) => desktopAi.handleTool(fromCardId, tool, args),
    sendToInbox: async (fromCardId, body, signal) => {
      if (!inboxService) return { error: "수신함이 아직 준비되지 않았습니다" };
      const rec = claudeSessions.get(fromCardId);
      return inboxService.sendFromSession(rec?.cwd ?? "", rec?.title ?? "Claude", body, fromCardId, signal);
    },
    askChannel: async (fromCardId, body) => {
      if (!inboxService) return { error: "수신함이 아직 준비되지 않았습니다" };
      const rec = claudeSessions.get(fromCardId);
      return inboxService.askChannel(fromCardId, rec?.title ?? "Claude", body);
    },
    flowTool: async (fromCardId, tool, args, signal) =>
      flowMcp ? flowMcp.handle(fromCardId, tool, args, signal) : { error: "Flows are not ready yet" },
  });
  return claudeHost;
}

/** The CLI is gone and sent no hook: its turn is over, and not well. */
function endLostTurn(cardId: string): void {
  const rec = claudeSessions.get(cardId);
  if (!rec || (rec.status !== "running" && rec.status !== "waiting")) return;
  const prev = rec.status;
  rec.status = "error";
  claudeHost?.noteStatus(cardId, "error");
  remote?.changed();
  sendToWindow("claude:hook", {
    cardId,
    event: "ProcessExit",
    status: "error",
    ...(rec.agent ? { agent: rec.agent } : {}),
  });
  notifyClaudeStatus({
    win: mainWindow,
    locale: appSettings.locale,
    cardId,
    title: rec.title,
    prev,
    status: "error",
  });
}

/**
 * A killed `claude` leaves its card's shell running, so no PTY exit follows.
 * The shell that runs it names the card's settings file for exactly as long as
 * the CLI lives. Not on Windows: -NoExit keeps the command line.
 */
const lostClaude = new Set<string>();
function watchClaudeProcesses(): void {
  if (process.platform === "win32") return;
  setInterval(() => {
    for (const [cardId, rec] of claudeSessions) {
      if (rec.agent || (rec.status !== "running" && rec.status !== "waiting")) {
        lostClaude.delete(cardId);
        continue;
      }
      execFile("pgrep", ["-f", `claude-hooks/${cardId}.json`], { timeout: 2000 }, (err) => {
        // Exit 1 is "no match"; anything else says nothing about the CLI.
        if (err?.code !== 1) lostClaude.delete(cardId);
        // Twice in a row, so a SessionEnd still on its way gets there first.
        else if (lostClaude.delete(cardId)) endLostTurn(cardId);
        else lostClaude.add(cardId);
      });
    }
  }, 5000);
}

function unregisterClaudeByTab(tabId: string): void {
  const cardId = claudeTabToCard.get(tabId);
  if (!cardId) return;
  claudeTabToCard.delete(tabId);
  claudeSessions.delete(cardId);
  nextSteps.forget(cardId);
  remote?.closed(tabId);
}
function clampUnit(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

let appSettings: AppSettings = {
  locale: "ko",
  localShell: "powershell",
  boardSize: "auto",
  christmasTheme: false,
  christmasSnowAmount: 0.55,
  christmasSnowSpeed: 0.5,
  christmasSnowSmooth: false,
  autumnTheme: false,
  autumnLeafAmount: 0.55,
  autumnLeafSpeed: 0.5,
  sakuraTheme: false,
  sakuraPetalAmount: 0.55,
  sakuraPetalSpeed: 0.5,
  rainTheme: false,
  rainAmount: 0.55,
  rainSpeed: 0.5,
  firefliesTheme: false,
  firefliesAmount: 0.55,
  firefliesSpeed: 0.5,
  journalBackupEnabled: false,
  journalBackupPath: null,
  journalBackupLastAt: null,
};

function normalizeLocalShell(value: unknown): LocalShellId {
  if (value === "cmd" || value === "gitbash" || value === "powershell") {
    return value;
  }
  return "powershell";
}

function normalizeBoardSize(value: unknown): BoardSizeId {
  if (
    value === "s" ||
    value === "m" ||
    value === "l" ||
    value === "xl" ||
    value === "2xl" ||
    value === "3xl" ||
    value === "auto"
  ) {
    return value;
  }
  return "auto";
}

function localPtyOpts(size?: { cols?: number; rows?: number; cwd?: string }) {
  const cwd =
    typeof size?.cwd === "string" && size.cwd.trim() ? size.cwd.trim() : undefined;
  return {
    cols: size?.cols,
    rows: size?.rows,
    cwd,
    shellKind:
      process.platform === "win32" ? appSettings.localShell : undefined,
  };
}

/** Installed external editors, with app icons (icons cached by path). */
const editorIconCache = new Map<string, string | undefined>();

async function listExternalEditors(): Promise<
  Array<{ id: string; name: string; icon?: string }>
> {
  const eds = detectExternalEditors();
  return Promise.all(
    eds.map(async (ed) => {
      if (!editorIconCache.has(ed.appPath)) {
        let icon: string | undefined;
        try {
          const img = await app.getFileIcon(ed.appPath, { size: "normal" });
          icon = img.isEmpty() ? undefined : img.toDataURL();
        } catch {
          icon = undefined;
        }
        editorIconCache.set(ed.appPath, icon);
      }
      return { id: ed.id, name: ed.name, icon: editorIconCache.get(ed.appPath) };
    })
  );
}

/** Open a local folder in an installed editor picked by id. */
async function openPathInEditor(
  editorId?: string,
  targetPath?: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const raw = typeof targetPath === "string" ? targetPath.trim() : "";
  if (!raw) return { ok: false, error: "empty" };
  const dir = path.resolve(raw);
  if (!existsSync(dir)) return { ok: false, error: "not_found" };
  const ed = detectExternalEditors().find((e) => e.id === editorId);
  if (!ed) return { ok: false, error: "editor_not_found" };
  return launchExternalEditor(ed, dir);
}

function registerAutomations(): void {
  const svc = createAutomationsService({
    dataDir,
    locale: () => appSettings.locale,
    canOpenCard: () => automationsRendererReady && !!mainWindow && !mainWindow.isDestroyed(),
    send: (channel, payload) => sendToWindow(channel, payload),
    runPrint: runClaudePrint,
    notify: ({ title, body, automationId }) => {
      if (!Notification.isSupported()) return;
      const n = new Notification({ title, body });
      n.on("click", () => {
        const win = mainWindow;
        if (!win || win.isDestroyed()) return;
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        win.webContents.send("automations:focus", automationId);
      });
      n.show();
    },
  });
  ipcMain.handle("automations:list", () => svc.list());
  ipcMain.handle("automations:upsert", (_e, input) => svc.upsert(input));
  ipcMain.handle("automations:set-enabled", (_e, id: string, enabled: boolean) =>
    svc.setEnabled(id, enabled === true)
  );
  ipcMain.handle("automations:remove", (_e, id: string) => svc.remove(id));
  ipcMain.handle("automations:run", (_e, id: string) => svc.runNow(id));
  ipcMain.handle("automations:dismiss-missed", (_e, id: string) => svc.dismissMissed(id));
  ipcMain.handle("automations:renderer-ready", () => {
    // Renderer mounted: cards can open now. Catch up on anything already due/missed.
    automationsRendererReady = true;
    void svc.check();
    return { ok: true };
  });
  powerMonitor.on("resume", () => setTimeout(() => void svc.check(), 3_000));
  svc.start();
}

function dataDir(): string {
  return path.join(app.getPath("userData"), "drift");
}

/** Models the installed `codex` / `gemini` CLIs offer. */
const codexModels = createModelStore(queryCodexModels);
const geminiModels = createModelStore(queryGeminiModels);

/** `/model` list read from the installed `claude` CLI (cached on disk). */
const claudeModels = createClaudeModelStore(
  () => path.join(dataDir(), "claude-models.json"),
  (catalog) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send("claude:models-changed", catalog);
    }
  }
);

function brandAsset(...parts: string[]): string {
  return path.join(__dirname, "../resources/brand", ...parts);
}

function loadAppIcon(): NativeImage | undefined {
  const candidates =
    process.platform === "win32"
      ? [brandAsset("icon.ico"), brandAsset("icon.png")]
      : [brandAsset("icon.icns"), brandAsset("icon.png"), brandAsset("icon.ico")];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const image = nativeImage.createFromPath(file);
    if (!image.isEmpty()) return image;
  }
  return undefined;
}

function settingsPath(): string {
  return path.join(dataDir(), "settings.json");
}

function boardPath(): string {
  return path.join(dataDir(), "board.json");
}

function claudeUsageCachePath(): string {
  return path.join(dataDir(), "claude-usage-cache.json");
}

type ClaudeUsageCache = {
  fiveHour?: { usedPercent: number; resetsAt?: number };
  sevenDay?: { usedPercent: number; resetsAt?: number };
  updatedAt: number;
};

function pruneClaudeUsageWindow(
  window: { usedPercent: number; resetsAt?: number } | undefined
): { usedPercent: number; resetsAt?: number } | undefined {
  if (!window) return undefined;
  if (
    typeof window.resetsAt === "number" &&
    Number.isFinite(window.resetsAt) &&
    window.resetsAt * 1000 <= Date.now()
  ) {
    return undefined;
  }
  return window;
}

function sanitizeClaudeUsageCache(
  raw: Partial<ClaudeUsageCache> | null | undefined
): ClaudeUsageCache | null {
  if (!raw || typeof raw.updatedAt !== "number") return null;
  const fiveHour = pruneClaudeUsageWindow(raw.fiveHour);
  const sevenDay = pruneClaudeUsageWindow(raw.sevenDay);
  if (!fiveHour && !sevenDay) return null;
  return {
    fiveHour,
    sevenDay,
    updatedAt: raw.updatedAt,
  };
}

async function loadClaudeUsageCache(): Promise<ClaudeUsageCache | null> {
  try {
    const raw = JSON.parse(
      await readFile(claudeUsageCachePath(), "utf8")
    ) as Partial<ClaudeUsageCache>;
    return sanitizeClaudeUsageCache(raw);
  } catch {
    return null;
  }
}

async function saveClaudeUsageCache(next: ClaudeUsageCache): Promise<void> {
  const cleaned = sanitizeClaudeUsageCache(next);
  if (!cleaned) return;
  await mkdir(dataDir(), { recursive: true });
  await writeFileAtomic(claudeUsageCachePath(), JSON.stringify(cleaned, null, 2));
}

function normalizeLocale(value: unknown): AppLocale {
  return value === "en" ? "en" : "ko";
}

async function loadSettings(): Promise<AppSettings> {
  try {
    const parsed = await readJsonSafe<Partial<AppSettings>>(
      settingsPath(),
      (v) => !!v && typeof v === "object"
    );
    if (!parsed) throw new Error("no settings");
    return {
      locale: normalizeLocale(parsed.locale),
      localShell: normalizeLocalShell(parsed.localShell),
      boardSize: normalizeBoardSize(parsed.boardSize),
      christmasTheme: parsed.christmasTheme === true,
      christmasSnowAmount: clampUnit(parsed.christmasSnowAmount, 0.55),
      christmasSnowSpeed: clampUnit(parsed.christmasSnowSpeed, 0.5),
      christmasSnowSmooth: parsed.christmasSnowSmooth === true,
      autumnTheme: parsed.autumnTheme === true,
      autumnLeafAmount: clampUnit(parsed.autumnLeafAmount, 0.55),
      autumnLeafSpeed: clampUnit(parsed.autumnLeafSpeed, 0.5),
      sakuraTheme: parsed.sakuraTheme === true,
      sakuraPetalAmount: clampUnit(parsed.sakuraPetalAmount, 0.55),
      sakuraPetalSpeed: clampUnit(parsed.sakuraPetalSpeed, 0.5),
      rainTheme: parsed.rainTheme === true,
      rainAmount: clampUnit(parsed.rainAmount, 0.55),
      rainSpeed: clampUnit(parsed.rainSpeed, 0.5),
      firefliesTheme: parsed.firefliesTheme === true,
      firefliesAmount: clampUnit(parsed.firefliesAmount, 0.55),
      firefliesSpeed: clampUnit(parsed.firefliesSpeed, 0.5),
      journalBackupEnabled: parsed.journalBackupEnabled === true,
      journalBackupPath:
        typeof parsed.journalBackupPath === "string" &&
        parsed.journalBackupPath.trim()
          ? parsed.journalBackupPath.trim()
          : null,
      journalBackupLastAt:
        typeof parsed.journalBackupLastAt === "string" &&
        parsed.journalBackupLastAt.trim()
          ? parsed.journalBackupLastAt.trim()
          : null,
    };
  } catch {
    return {
      locale: "ko",
      localShell: "powershell",
      boardSize: "auto",
      christmasTheme: false,
      christmasSnowAmount: 0.55,
      christmasSnowSpeed: 0.5,
      christmasSnowSmooth: false,
      autumnTheme: false,
      autumnLeafAmount: 0.55,
      autumnLeafSpeed: 0.5,
      sakuraTheme: false,
      sakuraPetalAmount: 0.55,
      sakuraPetalSpeed: 0.5,
      rainTheme: false,
      rainAmount: 0.55,
      rainSpeed: 0.5,
      firefliesTheme: false,
      firefliesAmount: 0.55,
      firefliesSpeed: 0.5,
      journalBackupEnabled: false,
      journalBackupPath: null,
      journalBackupLastAt: null,
    };
  }
}

async function saveSettings(next: AppSettings): Promise<void> {
  const { mkdir } = await import("node:fs/promises");
  await mkdir(dataDir(), { recursive: true });
  appSettings = next;
  await writeFileAtomic(settingsPath(), JSON.stringify(next, null, 2));
}

let journalBackupInFlight: Promise<
  | { ok: true; path: string; exportedAt: string }
  | { error: string }
> | null = null;

async function runJournalBackupNow(opts?: {
  force?: boolean;
}): Promise<
  | { ok: true; path: string; exportedAt: string }
  | { error: string }
> {
  if (journalBackupInFlight) return journalBackupInFlight;
  if (!appSettings.journalBackupEnabled && !opts?.force) {
    return { error: "disabled" };
  }
  const backupRoot = appSettings.journalBackupPath?.trim();
  if (!backupRoot) return { error: "no_path" };

  journalBackupInFlight = (async () => {
    const result = await createJournalBackup({ backupRoot });
    if ("ok" in result && result.ok) {
      await saveSettings({
        ...appSettings,
        journalBackupLastAt: result.exportedAt,
      });
    }
    return result;
  })();
  try {
    return await journalBackupInFlight;
  } finally {
    journalBackupInFlight = null;
  }
}

async function maybeRunScheduledJournalBackup(): Promise<void> {
  if (!appSettings.journalBackupEnabled) return;
  if (!appSettings.journalBackupPath?.trim()) return;
  if (!shouldRunScheduledJournalBackup(appSettings.journalBackupLastAt)) return;
  const result = await runJournalBackupNow();
  if ("error" in result) {
    console.warn("[journal-backup] scheduled backup failed:", result.error);
  }
}

function sendShortcut(
  action: string,
  payload?: Record<string, unknown>
): void {
  sendToWindow("app:shortcut", { action, ...payload });
}

function setWindowZoom(factor: number): void {
  const wc = mainWindow?.webContents;
  if (!wc) return;
  const next = Math.min(2, Math.max(0.5, factor));
  wc.setZoomFactor(next);
  sendShortcut("refit-terminals");
}

function nudgeWindowZoom(delta: number): void {
  const wc = mainWindow?.webContents;
  if (!wc) return;
  setWindowZoom(wc.getZoomFactor() + delta);
}

function buildApplicationMenu(): void {
  const isMac = process.platform === "darwin";
  const tabItems: MenuItemConstructorOptions[] = [];
  for (let i = 1; i <= 9; i++) {
    tabItems.push({
      label: `Tab ${i}`,
      accelerator: `CmdOrCtrl+${i}`,
      click: () => sendShortcut("focus-tab", { index: i - 1 }),
    });
  }

  const fileMenu: MenuItemConstructorOptions = {
    label: "File",
    submenu: [
      {
        label: "Save",
        accelerator: "CmdOrCtrl+S",
        click: () => sendShortcut("save"),
      },
      {
        label: "Find",
        accelerator: "CmdOrCtrl+F",
        click: () => sendShortcut("find"),
      },
      {
        label: "수신함으로 보내기",
        accelerator: "CmdOrCtrl+Shift+I",
        click: () => sendShortcut("inbox-send"),
      },
      { type: "separator" },
      {
        label: "Close Tab",
        accelerator: "CmdOrCtrl+W",
        click: () => sendShortcut("close-tab"),
      },
    ],
  };

  const editMenu: MenuItemConstructorOptions = {
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      ...(isMac ? [{ role: "pasteAndMatchStyle" as const }] : []),
      { role: "delete" },
      { role: "selectAll" },
      { type: "separator" },
      {
        label: "Toggle Line Comment",
        accelerator: "CmdOrCtrl+/",
        click: () => sendShortcut("toggle-comment"),
      },
    ],
  };

  const shellMenu: MenuItemConstructorOptions = {
    label: "Shell",
    submenu: [
      {
        label: "New Local Terminal",
        accelerator: "CmdOrCtrl+T",
        click: () => sendShortcut("new-local"),
      },
      { type: "separator" },
      {
        label: "Clear Scrollback",
        accelerator: "CmdOrCtrl+K",
        click: () => sendShortcut("clear"),
      },
      { type: "separator" },
      {
        label: "Previous Tab",
        accelerator: "CmdOrCtrl+Shift+[",
        click: () => sendShortcut("prev-tab"),
      },
      {
        label: "Next Tab",
        accelerator: "CmdOrCtrl+Shift+]",
        click: () => sendShortcut("next-tab"),
      },
      { type: "separator" },
      ...tabItems,
    ],
  };

  const viewMenu: MenuItemConstructorOptions = {
    label: "View",
    submenu: [
      {
        label: "Actual Size",
        accelerator: "CmdOrCtrl+0",
        click: () => setWindowZoom(1),
      },
      {
        label: "Zoom In",
        accelerator: "CmdOrCtrl+=",
        click: () => nudgeWindowZoom(0.1),
      },
      {
        label: "Zoom Out",
        accelerator: "CmdOrCtrl+-",
        click: () => nudgeWindowZoom(-0.1),
      },
      { type: "separator" },
      {
        label: "Arrange Cards by Session",
        // mac ⌥⌘A; Windows avoids Ctrl+Alt (AltGr) → Ctrl+Shift+A
        accelerator: isMac ? "Alt+CmdOrCtrl+A" : "Ctrl+Shift+A",
        click: () => sendShortcut("arrange-cards"),
      },
      {
        label: "Fill Terminals Edge to Edge",
        // mac ⌥⌘S; Win Ctrl+Shift+E (avoid Save As on Ctrl+Shift+S)
        accelerator: isMac ? "Alt+CmdOrCtrl+S" : "Ctrl+Shift+E",
        click: () => sendShortcut("tile-terminals"),
      },
      {
        label: "Fit Terminals with Gaps",
        // mac ⌥⌘F; Win Ctrl+Shift+G (avoid Find-in-files on Ctrl+Shift+F)
        accelerator: isMac ? "Alt+CmdOrCtrl+F" : "Ctrl+Shift+G",
        click: () => sendShortcut("fit-terminals"),
      },
      {
        label: "Broadcast Input",
        accelerator: isMac ? "Alt+CmdOrCtrl+B" : "Ctrl+Shift+B",
        click: () => sendShortcut("broadcast-input"),
      },
      { type: "separator" },
      // Packaged: never reload — it orphans live PTYs and wipes xterm history.
      // Dev builds keep Reload for Vite HMR / renderer iteration.
      ...(!app.isPackaged
        ? ([
            { role: "reload" as const },
            { role: "forceReload" as const },
          ] as const)
        : []),
      // Not role "toggleDevTools": that ignores which board card is focused.
      {
        label: "Toggle Developer Tools",
        accelerator: isMac ? "Alt+Command+I" : "Ctrl+Shift+I",
        click: (_item, win) => {
          const wc = mainWindow?.webContents;
          // Popups, the app's own open devtools and a crashed board need no lookup.
          if (win && win !== mainWindow) (win as BrowserWindow).webContents.toggleDevTools();
          else if (wc?.isDevToolsFocused() || wc?.isCrashed()) wc.toggleDevTools();
          else sendShortcut("toggle-devtools");
        },
      },
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  };

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: "Drift",
            submenu: [
              { role: "about" as const },
              { type: "separator" as const },
              {
                label: "Settings…",
                accelerator: "CmdOrCtrl+,",
                click: () => sendShortcut("settings"),
              },
              { type: "separator" as const },
              { role: "services" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : [
          {
            label: "Drift",
            submenu: [
              {
                label: "Settings…",
                accelerator: "CmdOrCtrl+,",
                click: () => sendShortcut("settings"),
              },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]),
    fileMenu,
    editMenu,
    shellMenu,
    viewMenu,
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        ...(isMac
          ? [{ type: "separator" as const }, { role: "front" as const }]
          : [{ role: "close" as const }]),
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "Keyboard Shortcuts",
          accelerator: "CmdOrCtrl+Shift+/",
          click: () => sendShortcut("keyboard-shortcuts"),
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** Browser-style page zoom steps for board web cards. */
const WEB_ZOOM_LEVELS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

function stepWebZoom(current: number, dir: 1 | -1): number {
  if (dir > 0) {
    return WEB_ZOOM_LEVELS.find((l) => l > current + 0.001) ?? WEB_ZOOM_LEVELS[WEB_ZOOM_LEVELS.length - 1];
  }
  const lower = [...WEB_ZOOM_LEVELS].reverse().find((l) => l < current - 0.001);
  return lower ?? WEB_ZOOM_LEVELS[0];
}

async function askWebCardPermission(origin: string, kinds: AskKind[]): Promise<boolean> {
  if (!mainWindow) return false;
  const ko = appSettings.locale === "ko";
  const names: Record<AskKind, [string, string]> = {
    camera: ["카메라", "camera"],
    microphone: ["마이크", "microphone"],
    geolocation: ["위치", "location"],
    notifications: ["알림", "notifications"],
    clipboard: ["클립보드 읽기", "clipboard reading"],
    external: ["다른 앱 열기", "opening another app"],
  };
  const what = kinds.map((k) => names[k][ko ? 0 : 1]).join(", ");
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: "question",
    buttons: ko ? ["거부", "허용"] : ["Deny", "Allow"],
    defaultId: 0,
    cancelId: 0,
    message: ko ? `웹 카드에서 ${what} 권한을 요청합니다` : `A web card is asking for ${what}`,
    detail: origin,
  });
  if (response !== 1) return false;
  if (process.platform === "darwin") {
    for (const k of kinds) {
      if (k !== "camera" && k !== "microphone") continue;
      if (!(await systemPreferences.askForMediaAccess(k))) return false;
    }
  }
  return true;
}

const unsavedGuard = createUnsavedGuard((names) => {
  const ko = appSettings.locale === "ko";
  const opts: Electron.MessageBoxSyncOptions = {
    type: "warning",
    buttons: ko ? ["저장하지 않고 닫기", "취소"] : ["Discard changes", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    message: ko ? "저장하지 않은 변경 사항이 있습니다" : "You have unsaved changes",
    detail: names.join("\n"),
  };
  const response = mainWindow ? dialog.showMessageBoxSync(mainWindow, opts) : dialog.showMessageBoxSync(opts);
  return response === 0;
});
ipcMain.on("editor:dirty", (e, names: unknown) => {
  if (e.sender !== mainWindow?.webContents || !Array.isArray(names)) return;
  unsavedGuard.set(names.map(String));
});

let webContentsGuarded = false;

function createWindow(): void {
  const icon = loadAppIcon();
  // Match renderer --chrome so the caption overlay blends with the titlebar.
  const chromeBg = "#0b0d11";
  const chromeFg = "#8b95a1";
  // Guard <webview> guests used by board web cards: no preload, no Node, http(s) only.
  // Once per app: the window is recreated on macOS after it is closed.
  if (!webContentsGuarded) app.on("web-contents-created", (_event, contents) => {
    if (contents.getType() === "webview") {
      // Browser behavior for window.open / target=_blank inside a web card:
      // - a link opened as a tab (target=_blank, Cmd+click) → new board web card
      // - a real popup (window.open with features, e.g. OAuth login) → a popup
      //   window that keeps window.opener, so the login can report back.
      contents.setWindowOpenHandler((details) => {
        const url = details.url;
        const isHttp = /^https?:\/\//i.test(url);
        if (!isHttp && url !== "about:blank") return { action: "deny" };
        if (
          isHttp &&
          (details.disposition === "foreground-tab" ||
            details.disposition === "background-tab")
        ) {
          sendToWindow("web:open-tab", {
            webContentsId: contents.id,
            url,
          });
          return { action: "deny" };
        }
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            width: 520,
            height: 720,
            parent: mainWindow ?? undefined,
            autoHideMenuBar: true,
            backgroundColor: "#ffffff",
            webPreferences: {
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
            },
          },
        };
      });
      contents.on("context-menu", (_e, params) => {
        const template = webCardMenuTemplate(contents, params, {
          ko: appSettings.locale === "ko",
          openInCard: (url) => {
            sendToWindow("web:open-tab", { webContentsId: contents.id, url });
          },
          copyText: (text) => clipboard.writeText(text),
        });
        Menu.buildFromTemplate(template).popup({ window: mainWindow ?? undefined });
      });
      // Page zoom keys while focus is inside a web card's page (Cmd/Ctrl + = - 0).
      contents.on("before-input-event", (event, input) => {
        if (input.type !== "keyDown") return;
        const isMac = process.platform === "darwin";
        // Developer tools for this page, not the app window (which the View menu targets).
        if (isDevToolsKey(input, isMac)) {
          event.preventDefault();
          toggleDevTools(contents);
          return;
        }
        // Browser history keys: Cmd+[ / Cmd+] (macOS), Alt+← / Alt+→ (Windows/Linux).
        const navBack = isMac
          ? input.meta && !input.alt && input.key === "["
          : input.alt && !input.control && input.key === "ArrowLeft";
        const navForward = isMac
          ? input.meta && !input.alt && input.key === "]"
          : input.alt && !input.control && input.key === "ArrowRight";
        if (navBack || navForward) {
          event.preventDefault();
          const history = contents.navigationHistory;
          if (navBack && history.canGoBack()) history.goBack();
          if (navForward && history.canGoForward()) history.goForward();
          return;
        }
        const mod = isMac ? input.meta : input.control;
        if (!mod || input.alt) return;
        let next: number;
        if (input.key === "=" || input.key === "+") {
          next = stepWebZoom(contents.getZoomFactor(), 1);
        } else if (input.key === "-" || input.key === "_") {
          next = stepWebZoom(contents.getZoomFactor(), -1);
        } else if (input.key === "0") {
          next = 1;
        } else {
          return;
        }
        event.preventDefault();
        contents.setZoomFactor(next);
        sendToWindow("web:zoom", {
          webContentsId: contents.id,
          factor: next,
        });
      });
    }
    contents.on("will-attach-webview", (event, webPreferences, params) => {
      delete webPreferences.preload;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      webPreferences.sandbox = true;
      if (!/^https?:\/\//i.test(params.src ?? "")) event.preventDefault();
    });
  });

  webContentsGuarded = true;

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    title: "Drift",
    backgroundColor: chromeBg,
    show: false,
    ...(icon ? { icon } : {}),
    ...(process.platform === "darwin"
      ? {
          titleBarStyle: "hiddenInset" as const,
          trafficLightPosition: { x: 16, y: 14 },
        }
      : process.platform === "win32"
        ? {
            // Frameless chrome like Cursor/VS Code: content paints into the
            // titlebar; Windows still draws min/max/close via the overlay.
            titleBarStyle: "hidden" as const,
            titleBarOverlay: {
              color: chromeBg,
              symbolColor: chromeFg,
              height: 40,
            },
            autoHideMenuBar: true,
          }
        : {
            autoHideMenuBar: true,
          }),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Board web cards render pages with <webview>.
      webviewTag: true,
    },
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });
  // Automations may open cards only after the renderer mounted its listeners.
  automationsRendererReady = false;
  const created = mainWindow;
  created.on("close", (e) => {
    if (!unsavedGuard.allow()) e.preventDefault();
  });
  // A new renderer (dev reload, crash) has no edits to protect.
  created.webContents.on("did-finish-load", () => unsavedGuard.set([]));
  created.webContents.on("render-process-gone", () => unsavedGuard.set([]));
  created.on("closed", () => {
    unsavedGuard.set([]);
    automationsRendererReady = false;
    if (mainWindow === created) mainWindow = null;
  });

  // Cmd/Ctrl+R and F5 still fire as browser reload even without the menu item.
  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (!app.isPackaged) return;
    if (input.type !== "keyDown") return;
    const key = input.key.toLowerCase();
    if (key === "f5") {
      event.preventDefault();
      return;
    }
    if ((input.meta || input.control) && key === "r") {
      event.preventDefault();
    }
  });

  // Allow mic for meeting recording (getUserMedia + SpeechRecognition).
  session.defaultSession.setPermissionRequestHandler(
    (_wc, permission, callback) => {
      callback(permission === "media");
    }
  );
  session.defaultSession.setPermissionCheckHandler(
    (_wc, permission) => permission === "media"
  );

  guardWebCardPermissions(session.fromPartition("persist:drift-web"), askWebCardPermission);

  // A reload (dev HMR, Cmd+R in dev, crash) starts a fresh renderer that
  // restores cards by spawning new PTYs — it can't reattach to the old ones.
  // Kill them, or every reload leaves the previous Claude/shell running.
  mainWindow.webContents.on("did-start-navigation", (details) => {
    if (!details.isMainFrame || details.isSameDocument) return;
    automationsRendererReady = false;
    disposeAllTabs();
  });
  mainWindow.webContents.on("render-process-gone", () => {
    disposeAllTabs();
  });

  guardAppWindowNavigation(mainWindow.webContents, (url) => void shell.openExternal(url));

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }
}

/** Tear down every PTY tab (renderer reload or window close). */
function disposeAllTabs(): void {
  for (const [tabId, tab] of tabs) {
    tab.unsub?.();
    tab.unsubExit?.();
    void tab.backend?.dispose();
    unregisterClaudeByTab(tabId);
  }
  tabs.clear();
  remoteMetricsCache.clear();
}

function emitTabCwd(tabId: string, cwd: string): void {
  const tab = tabs.get(tabId);
  if (!tab || !cwd) return;
  if (tab.lastCwd === cwd) return;
  tab.lastCwd = cwd;
  if (
    tab.backend &&
    tab.backend.target.kind === "ssh" &&
    "setCwd" in tab.backend
  ) {
    tab.backend.setCwd(cwd);
  }
  sendToWindow("term:cwd", { tabId, cwd });
}

/** Local interactive shell has a foreground/background child (command running). */
function localShellHasChildren(pid: number): Promise<boolean> {
  if (!Number.isFinite(pid) || pid <= 0) return Promise.resolve(false);
  // Async: a sync powershell launch on Windows froze the main process (and
  // every terminal) for up to 1.5s.
  return new Promise((resolve) => {
    const done = (err: Error | null, stdout: string, win: boolean): void => {
      if (win) resolve((stdout || "").trim().toLowerCase() === "true");
      else resolve(!err && (stdout || "").trim().length > 0);
    };
    try {
      if (process.platform === "win32") {
        execFile(
          "powershell.exe",
          [
            "-NoProfile",
            "-Command",
            `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}").Count -gt 0`,
          ],
          { encoding: "utf8", windowsHide: true, timeout: 1500 },
          (err, stdout) => done(err, stdout, true)
        );
        return;
      }
      execFile(
        "pgrep",
        ["-P", String(pid)],
        { encoding: "utf8", timeout: 800 },
        (err, stdout) => done(err, stdout, false)
      );
    } catch {
      resolve(false);
    }
  });
}

/** OSC 7: \x1b]7;file://host/path\x07 or ST-terminated. */
function consumeOsc7(tab: Tab, chunk: string): void {
  const merged = (tab.oscBuf ?? "") + chunk;
  tab.oscBuf = merged.length > 4000 ? merged.slice(-2000) : merged;
  const re = /\x1b\]7;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
  let match: RegExpExecArray | null;
  let lastPath: string | null = null;
  while ((match = re.exec(tab.oscBuf))) {
    const path = osc7ToPath(match[1] ?? "");
    if (path) lastPath = path;
  }
  // Drop consumed complete sequences; keep a short tail for split packets.
  const lastBell = Math.max(
    tab.oscBuf.lastIndexOf("\x07"),
    tab.oscBuf.lastIndexOf("\x1b\\")
  );
  if (lastBell >= 0) {
    tab.oscBuf = tab.oscBuf.slice(lastBell + 1);
  }
  if (lastPath) emitTabCwd(tab.id, lastPath);
}

function normalizeFsPath(p: string): string {
  try {
    // macOS often reports Hangul as NFD; NFC matches what users expect in the UI.
    return p.normalize("NFC");
  } catch {
    return p;
  }
}

function osc7ToPath(uri: string): string | null {
  const raw = uri.trim();
  if (!raw) return null;
  try {
    if (raw.startsWith("file://")) {
      const u = new URL(raw);
      const decoded = decodeURIComponent(u.pathname || "");
      return decoded ? normalizeFsPath(decoded) : null;
    }
  } catch {
    /* fall through */
  }
  const withoutScheme = raw.replace(/^file:\/\//, "");
  const idx = withoutScheme.indexOf("/");
  if (idx >= 0) return normalizeFsPath(withoutScheme.slice(idx));
  return withoutScheme.startsWith("/")
    ? normalizeFsPath(withoutScheme)
    : null;
}

function attachBackend(tabId: string, backend: Backend): void {
  const tab = tabs.get(tabId);
  if (!tab) return;

  // Coalesce output chunks into one IPC message per few ms. ConPTY (Windows)
  // emits many tiny chunks; one message each floods IPC and xterm writes.
  let pendingOut = "";
  let flushTimer: NodeJS.Timeout | null = null;
  const flushOut = (): void => {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
    if (!pendingOut) return;
    const data = pendingOut;
    pendingOut = "";
    sendToWindow("term:data", { tabId, data });
  };

  const unsubData = backend.onData((data) => {
    consumeOsc7(tab, data);
    remote?.output(tabId, data);
    // Renderer mounts xterm after open returns; buffer early banner/password prompts.
    if (!tab.ready) {
      tab.buffer.push(data);
      if (tab.buffer.length > 200) {
        tab.buffer = tab.buffer.slice(-100);
      }
      return;
    }
    pendingOut += data;
    if (pendingOut.length >= 64 * 1024) flushOut();
    else if (!flushTimer) flushTimer = setTimeout(flushOut, 4);
  });
  const unsub = (): void => {
    unsubData();
    flushOut();
  };
  const unsubExit = backend.onExit(({ exitCode, signal }) => {
    const exited = claudeTabToCard.get(tabId);
    if (exited) endLostTurn(exited);
    const msg =
      `\r\n\x1b[90m[session ended: exit ${exitCode}` +
      (signal != null ? `, signal ${signal}` : "") +
      `]\x1b[0m\r\n`;
    if (!tab.ready) {
      tab.buffer.push(msg);
      return;
    }
    flushOut();
    sendToWindow("term:data", { tabId, data: msg });
  });
  tab.unsub = unsub;
  tab.unsubExit = unsubExit;
  void pollTabCwd(tabId);
  ensureCwdPolling();
}

async function pollTabCwd(tabId: string): Promise<void> {
  const tab = tabs.get(tabId);
  if (!tab?.backend || tab.backend.target.kind !== "local") return;
  try {
    const cwd = await tab.backend.getCwd();
    if (cwd) emitTabCwd(tabId, cwd);
  } catch {
    /* ignore */
  }
}

function ensureCwdPolling(): void {
  if (cwdPollTimer) return;
  cwdPollTimer = setInterval(() => {
    if (tabs.size === 0) {
      if (cwdPollTimer) clearInterval(cwdPollTimer);
      cwdPollTimer = null;
      return;
    }
    for (const id of tabs.keys()) {
      void pollTabCwd(id);
    }
  }, 600);
}

type FsListEntry = {
  name: string;
  path: string;
  kind: "dir" | "file";
  size?: number;
};

type FsListResult = {
  path: string;
  home?: string;
  entries: FsListEntry[];
  error?: string;
};

type TransferProgressPayload = {
  transferId: string;
  percent: number;
  transferred: number;
  total: number;
  currentName?: string;
};

function emitTransferProgress(payload: TransferProgressPayload): void {
  sendToWindow("fs:transfer-progress", payload);
}

type LocalCopyItem = {
  src: string;
  dest: string;
  size: number;
  name: string;
};

async function collectLocalCopyItems(
  sources: string[],
  destDir: string
): Promise<{ items: LocalCopyItem[]; total: number }> {
  const items: LocalCopyItem[] = [];
  let total = 0;

  async function walkFile(
    src: string,
    dest: string,
    name: string
  ): Promise<void> {
    const st = await stat(src);
    if (st.isFile()) {
      // Writing the destination would empty the source.
      if (await isSameFile(src, dest)) {
        throw new Error(`Source and destination are the same file: ${name}`);
      }
      items.push({ src, dest, size: st.size, name });
      total += st.size;
      return;
    }
    if (!st.isDirectory()) return;
    await mkdir(dest, { recursive: true });
    const names = await readdir(src);
    for (const child of names) {
      if (child === "." || child === "..") continue;
      await walkFile(path.join(src, child), path.join(dest, child), child);
    }
  }

  const destReal = path.resolve(destDir);
  for (const src of sources) {
    const base = path.basename(src);
    if (!base || base === "." || base === "..") continue;
    const dest = path.join(destReal, base);
    // Real paths: the destination folder may be a symlink back to the source.
    const real = (p: string) => realpath(p).catch(() => path.resolve(p));
    const srcResolved = await real(src);
    const destDirReal = await real(destReal);
    const destResolved = await real(path.join(destDirReal, base));
    if (
      srcResolved === destDirReal ||
      destResolved === srcResolved ||
      destResolved.startsWith(srcResolved + path.sep)
    ) {
      continue;
    }
    await walkFile(src, dest, base);
  }
  return { items, total };
}

async function copyLocalWithProgress(
  sources: string[],
  destDir: string,
  transferId: string
): Promise<{ ok: true; copied: string[] } | { error: string }> {
  try {
    await mkdir(destDir, { recursive: true });
    const destStat = await stat(destDir);
    if (!destStat.isDirectory()) return { error: "Not a directory" };
    const destReal = path.resolve(destDir);
    const { items, total } = await collectLocalCopyItems(sources, destDir);
    if (!items.length) return { error: "No files" };

    emitTransferProgress({
      transferId,
      percent: 0,
      transferred: 0,
      total: total || 1,
      currentName: items[0]?.name,
    });

    let transferred = 0;
    let lastEmitAt = 0;
    const emit = (force = false, currentName?: string) => {
      const now = Date.now();
      if (!force && now - lastEmitAt < 80) return;
      lastEmitAt = now;
      emitTransferProgress({
        transferId,
        percent:
          total > 0 ? Math.min(99, Math.round((transferred / total) * 100)) : 0,
        transferred: Math.min(transferred, total),
        total: total || 1,
        currentName,
      });
    };
    for (const item of items) {
      await mkdir(path.dirname(item.dest), { recursive: true });
      if (item.size === 0) {
        await pipeline(createReadStream(item.src), createWriteStream(item.dest));
        emit(true, item.name);
      } else {
        await new Promise<void>((resolve, reject) => {
          const read = createReadStream(item.src);
          const write = createWriteStream(item.dest);
          read.on("data", (chunk: string | Buffer) => {
            const n =
              typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
            transferred += n;
            emit(false, item.name);
          });
          read.on("error", reject);
          write.on("error", reject);
          write.on("finish", () => {
            emit(true, item.name);
            resolve();
          });
          read.pipe(write);
        });
      }
    }

    emitTransferProgress({
      transferId,
      percent: 100,
      transferred: total || transferred,
      total: total || Math.max(transferred, 1),
    });

    const copied = sources
      .map((s) => path.join(destReal, path.basename(s)))
      .filter((dest) =>
        items.some((i) => i.dest === dest || i.dest.startsWith(dest + path.sep))
      );

    return { ok: true, copied };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

type TabMetrics = {
  source: "local" | "ssh";
  cpuPct: number;
  load1: number;
  memUsedBytes: number;
  memFreeBytes: number;
  memTotalBytes: number;
  cores: number;
  diskUsedPct: number;
  diskUsedBytes: number;
  diskTotalBytes: number;
  diskMount: string;
  gpuPct: number | null;
  gpuMemPct: number | null;
  gpuName: string | null;
  hostLabel?: string;
  error?: string;
};

async function readLocalDisk(
  mount = "/"
): Promise<{
  diskUsedPct: number;
  diskUsedBytes: number;
  diskTotalBytes: number;
  diskMount: string;
}> {
  try {
    const s = await statfs(mount);
    const bsize = Number(s.bsize) || 0;
    const total = Number(s.blocks) * bsize;
    const free = Number(s.bavail) * bsize;
    const used = Math.max(0, total - free);
    const diskUsedPct =
      total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
    return {
      diskUsedPct,
      diskUsedBytes: used,
      diskTotalBytes: total,
      diskMount: mount,
    };
  } catch {
    return {
      diskUsedPct: 0,
      diskUsedBytes: 0,
      diskTotalBytes: 0,
      diskMount: mount,
    };
  }
}

let lastCpuTimes: { idle: number; total: number } | null = null;

/** Busy share of all cores since the previous call (Windows has no loadavg). */
function cpuPctFromTimes(cpus: os.CpuInfo[]): number {
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  const prev = lastCpuTimes;
  lastCpuTimes = { idle, total };
  if (!prev || total <= prev.total) return 0;
  const busy = 1 - (idle - prev.idle) / (total - prev.total);
  return Math.max(0, Math.min(100, Math.round(busy * 100)));
}

async function collectLocalMetrics(): Promise<TabMetrics> {
  const cpus = os.cpus();
  const load1 = os.loadavg()[0] ?? 0;
  const cores = cpus.length || 1;
  const cpuPct =
    process.platform === "win32"
      ? cpuPctFromTimes(cpus)
      : Math.min(100, Math.round((load1 / cores) * 100));
  const memTotalBytes = os.totalmem();
  const memFreeBytes = os.freemem();
  const memUsedBytes = Math.max(0, memTotalBytes - memFreeBytes);
  const disk = await readLocalDisk("/");
  return {
    source: "local",
    cpuPct,
    load1,
    memUsedBytes,
    memFreeBytes,
    memTotalBytes,
    cores,
    ...disk,
    gpuPct: null,
    gpuMemPct: null,
    gpuName: null,
  };
}

const REMOTE_METRICS_SCRIPT = [
  "set +e",
  "LOAD=$(awk '{print $1}' /proc/loadavg 2>/dev/null)",
  "CORES=$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null || echo 1)",
  "MEM_TOTAL=$(awk '/^MemTotal:/ {print $2*1024}' /proc/meminfo 2>/dev/null)",
  "MEM_AVAIL=$(awk '/^MemAvailable:/ {print $2*1024}' /proc/meminfo 2>/dev/null)",
  "if [ -z \"$MEM_AVAIL\" ]; then MEM_AVAIL=$(awk '/^MemFree:/ {print $2*1024}' /proc/meminfo 2>/dev/null); fi",
  "DISK=$(df -PB1 / 2>/dev/null | awk 'NR==2 {gsub(/%/,\"\",$5); print $2\" \"$3\" \"$5}')",
  "GPU=$(nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total,name --format=csv,noheader,nounits 2>/dev/null | head -n 1)",
  'printf "load=%s\\n" "${LOAD:-0}"',
  'printf "cores=%s\\n" "${CORES:-1}"',
  'printf "mem_total=%s\\n" "${MEM_TOTAL:-0}"',
  'printf "mem_avail=%s\\n" "${MEM_AVAIL:-0}"',
  'printf "disk=%s\\n" "${DISK:-}"',
  'printf "gpu=%s\\n" "${GPU:-}"',
].join("; ");

function parseRemoteMetrics(
  stdout: string,
  hostLabel: string
): TabMetrics {
  const map = new Map<string, string>();
  for (const line of stdout.split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i <= 0) continue;
    map.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  const load1 = Number(map.get("load") || 0) || 0;
  const cores = Math.max(1, Number(map.get("cores") || 1) || 1);
  const memTotalBytes = Math.max(0, Number(map.get("mem_total") || 0) || 0);
  const memFreeBytes = Math.max(0, Number(map.get("mem_avail") || 0) || 0);
  const memUsedBytes = Math.max(0, memTotalBytes - memFreeBytes);
  const cpuPct = Math.min(100, Math.round((load1 / cores) * 100));

  let diskTotalBytes = 0;
  let diskUsedBytes = 0;
  let diskUsedPct = 0;
  const diskRaw = map.get("disk") || "";
  if (diskRaw) {
    const [t, u, p] = diskRaw.split(/\s+/);
    diskTotalBytes = Math.max(0, Number(t) || 0);
    diskUsedBytes = Math.max(0, Number(u) || 0);
    diskUsedPct = Math.min(100, Math.max(0, Number(p) || 0));
    if (!diskUsedPct && diskTotalBytes > 0) {
      diskUsedPct = Math.min(
        100,
        Math.round((diskUsedBytes / diskTotalBytes) * 100)
      );
    }
  }

  let gpuPct: number | null = null;
  let gpuMemPct: number | null = null;
  let gpuName: string | null = null;
  const gpuRaw = map.get("gpu") || "";
  if (gpuRaw && !/error|not found|failed/i.test(gpuRaw)) {
    const parts = gpuRaw.split(",").map((s) => s.trim());
    if (parts.length >= 3) {
      const util = Number(parts[0]);
      const memUsed = Number(parts[1]);
      const memTotal = Number(parts[2]);
      if (Number.isFinite(util)) gpuPct = Math.min(100, Math.max(0, Math.round(util)));
      if (Number.isFinite(memUsed) && Number.isFinite(memTotal) && memTotal > 0) {
        gpuMemPct = Math.min(100, Math.round((memUsed / memTotal) * 100));
      }
      if (parts[3]) gpuName = parts.slice(3).join(", ").trim() || null;
    }
  }

  return {
    source: "ssh",
    cpuPct,
    load1,
    memUsedBytes,
    memFreeBytes,
    memTotalBytes,
    cores,
    diskUsedPct,
    diskUsedBytes,
    diskTotalBytes,
    diskMount: "/",
    gpuPct,
    gpuMemPct,
    gpuName,
    hostLabel,
  };
}

const WIN_REMOTE_METRICS_TTL_MS = 15_000;
const remoteMetricsCache = new Map<string, { at: number; metrics: TabMetrics }>();

async function collectRemoteMetrics(
  backend: SshPtyBackend
): Promise<TabMetrics> {
  const hostLabel =
    backend.session.name ||
    `${backend.session.user}@${backend.session.host}`;
  try {
    const res = await backend.exec(REMOTE_METRICS_SCRIPT, {
      cwd: "~",
      timeoutMs: 8_000,
      shell: "plain",
    });
    if ((res.timedOut || res.exitCode !== 0) && !res.stdout.trim()) {
      return {
        source: "ssh",
        cpuPct: 0,
        load1: 0,
        memUsedBytes: 0,
        memFreeBytes: 0,
        memTotalBytes: 0,
        cores: 1,
        diskUsedPct: 0,
        diskUsedBytes: 0,
        diskTotalBytes: 0,
        diskMount: "/",
        gpuPct: null,
        gpuMemPct: null,
        gpuName: null,
        hostLabel,
        error: (
          res.timedOut
            ? "Metrics timed out"
            : res.stderr || `exit ${res.exitCode}`
        )
          .trim()
          .slice(0, 200),
      };
    }
    return parseRemoteMetrics(res.stdout || "", hostLabel);
  } catch (err) {
    return {
      source: "ssh",
      cpuPct: 0,
      load1: 0,
      memUsedBytes: 0,
      memFreeBytes: 0,
      memTotalBytes: 0,
      cores: 1,
      diskUsedPct: 0,
      diskUsedBytes: 0,
      diskTotalBytes: 0,
      diskMount: "/",
      gpuPct: null,
      gpuMemPct: null,
      gpuName: null,
      hostLabel,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const EDITOR_MAX_BYTES = 16_000_000;
const IMAGE_MAX_BYTES = 12_000_000;

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
};

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\"'\"'`)}'`;
}

function imageMimeFromPath(filePath: string): string | null {
  const ext = path.extname(filePath).toLowerCase();
  return IMAGE_MIME_BY_EXT[ext] ?? null;
}

function toImageResult(
  target: string,
  mime: string,
  buf: Buffer
): EditorReadResult {
  return {
    path: target,
    kind: "image",
    mime,
    dataUrl: `data:${mime};base64,${buf.toString("base64")}`,
  };
}

const PDF_MAX_BYTES = 200 * 1024 * 1024;

/** Bytes of a local PDF for the board's pdf.js viewer. */
async function readLocalPdf(
  filePath?: string
): Promise<{ path: string; data: Uint8Array } | { error: string }> {
  const raw = (filePath || "").trim();
  if (!raw) return { error: "No path" };
  const target = path.resolve(raw);
  if (!/\.pdf$/i.test(target)) return { error: "Not a PDF" };
  try {
    const st = await stat(target);
    if (!st.isFile()) return { error: "Not a file" };
    if (st.size > PDF_MAX_BYTES) return { error: "too_large" };
    const buf = await readFile(target);
    return { path: target, data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") return { error: "not_found" };
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** Parsed in the renderer, so keep it small enough not to freeze the board. */
const SHEET_MAX_BYTES = 20 * 1024 * 1024;

async function readLocalSheet(
  filePath?: string
): Promise<({ path: string; data: Uint8Array } & SheetMeta) | { error: string }> {
  const raw = (filePath || "").trim();
  if (!raw) return { error: "No path" };
  const target = path.resolve(raw);
  if (!/\.(xlsx|xlsm|xls|csv|tsv)$/i.test(target)) return { error: "Not a spreadsheet" };
  try {
    const st = await stat(target);
    if (!st.isFile()) return { error: "Not a file" };
    if (st.size > SHEET_MAX_BYTES) return { error: "too_large" };
    const buf = await readFile(target);
    const meta = sheetMeta(target, buf);
    if ("error" in meta) return meta;
    return { path: target, data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), ...meta };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") return { error: "not_found" };
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

function toTextResult(target: string, buf: Buffer, encoding?: string): EditorReadResult {
  const decoded = decodeText(buf, isTextEncoding(encoding) ? encoding : undefined);
  if ("binary" in decoded) return { error: "binary" };
  const { text, ...info } = decoded;
  return { path: target, kind: "text", content: text, version: contentVersion(buf), ...info };
}

/** The bytes to store, or why they can't be. */
function editorBytes(content: string, opts: EditorWriteOptions): { data: Buffer } | { error: string } {
  const encoding = isTextEncoding(opts.encoding) ? opts.encoding : "utf8";
  const out = encodeText(content, encoding, !!opts.bom);
  if ("unmappable" in out) {
    return {
      error:
        appSettings.locale === "ko"
          ? `이 인코딩으로 저장할 수 없는 문자가 있습니다: ${out.unmappable}`
          : `This encoding cannot represent: ${out.unmappable}`,
    };
  }
  return out.data.length > EDITOR_MAX_BYTES ? { error: "too_large" } : out;
}

async function readLocalTextFile(
  filePath?: string,
  encoding?: string
): Promise<EditorReadResult> {
  const target = path.resolve((filePath || "").trim());
  if (!target) return { error: "No path" };
  try {
    const st = await stat(target);
    if (!st.isFile()) return { error: "Not a file" };
    const mime = imageMimeFromPath(target);
    const maxBytes = mime ? IMAGE_MAX_BYTES : EDITOR_MAX_BYTES;
    if (st.size > maxBytes) return { error: "too_large" };
    const buf = await readFile(target);
    if (mime) return toImageResult(target, mime, buf);
    return toTextResult(target, buf, encoding);
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

async function writeLocalTextFile(
  filePath: string | undefined,
  content: string,
  opts: EditorWriteOptions = {}
): Promise<EditorWriteResult> {
  const target = path.resolve((filePath || "").trim());
  if (!target) return { error: "No path" };
  try {
    const next = editorBytes(content, opts);
    if ("error" in next) return next;
    if (opts.version && !opts.force) {
      const current = await readFile(target).catch((err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") return null;
        throw err;
      });
      const conflict = saveConflict(current, opts.version, next.data);
      if (conflict) return { conflict };
    }
    // A deleted file may have taken its folder with it.
    if (opts.force) await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, next.data);
    return { ok: true, path: target, version: contentVersion(next.data) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** Bytes of a remote file; null when there is no file at `target`. */
async function readRemoteBytes(
  backend: Backend,
  target: string,
  maxBytes: number
): Promise<Buffer | null | "too_large"> {
  const q = shellSingleQuote(target);
  // `test`/`[` do not accept `--`; a quoted path is enough.
  const probe = await backend.exec(
    `if [ -f ${q} ]; then wc -c < ${q}; else exit 41; fi`,
    { timeoutMs: 12_000, shell: "plain" }
  );
  if (probe.exitCode === 41) return null;
  if (probe.timedOut || (probe.exitCode != null && probe.exitCode !== 0)) {
    throw new Error((probe.stderr || "").trim() || "Read failed");
  }
  const size = Number((probe.stdout || "").trim());
  if (Number.isFinite(size) && size > maxBytes) return "too_large";
  const result = await backend.exec(`base64 < ${q}`, {
    timeoutMs: 30_000,
    shell: "plain",
  });
  if (result.timedOut) throw new Error("Read timed out");
  if (result.exitCode != null && result.exitCode !== 0) {
    throw new Error((result.stderr || "").trim() || "Read failed");
  }
  return Buffer.from((result.stdout || "").replace(/\s+/g, ""), "base64");
}

async function readRemoteTextFile(
  backend: Backend,
  filePath?: string,
  encoding?: string
): Promise<EditorReadResult> {
  const target = (filePath || "").trim();
  if (!target) return { error: "No path" };
  const mime = imageMimeFromPath(target);
  try {
    const buf = await readRemoteBytes(backend, target, mime ? IMAGE_MAX_BYTES : EDITOR_MAX_BYTES);
    if (buf === null) return { error: "Not a file" };
    if (buf === "too_large") return { error: "too_large" };
    if (mime) return toImageResult(target, mime, buf);
    return toTextResult(target, buf, encoding);
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

async function writeRemoteTextFile(
  backend: Backend,
  filePath: string | undefined,
  content: string,
  opts: EditorWriteOptions = {}
): Promise<EditorWriteResult> {
  const target = (filePath || "").trim();
  if (!target) return { error: "No path" };
  try {
    const next = editorBytes(content, opts);
    if ("error" in next) return next;
    if (opts.version && !opts.force) {
      const current = await readRemoteBytes(backend, target, EDITOR_MAX_BYTES);
      // Grown past the editor limit: certainly not what was read.
      const conflict =
        current === "too_large" ? "changed" : saveConflict(current, opts.version, next.data);
      if (conflict) return { conflict };
    }
    // Pipe base64 on stdin — do not put the body in argv. Windows
    // CreateProcess fails with spawn ENAMETOOLONG for medium/large files.
    const result = await backend.exec(remoteWriteCommand(target, next.data.length), {
      timeoutMs: 30_000,
      stdin: next.data.toString("base64"),
      shell: "plain",
    });
    if (result.timedOut) return { error: "Write timed out" };
    if (result.exitCode !== 0) {
      return {
        error: (result.stderr || "").trim() || "Write failed",
      };
    }
    return { ok: true, path: target, version: contentVersion(next.data) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

async function listLocalDir(dirPath?: string): Promise<FsListResult> {
  const home = os.homedir();
  const target = path.resolve(dirPath?.trim() || home);
  try {
    const info = await stat(target);
    if (!info.isDirectory()) {
      return { error: "Not a directory", path: target, entries: [] };
    }
    const names = await readdir(target);
    const entries: FsListEntry[] = [];
    for (const name of names) {
      if (name === "." || name === "..") continue;
      const full = path.join(target, name);
      try {
        const st = await stat(full);
        entries.push({
          name,
          path: full,
          kind: st.isDirectory() ? "dir" : "file",
          size: st.isDirectory() ? undefined : st.size,
        });
      } catch {
        /* skip unreadable */
      }
    }
    entries.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
    return { path: target, home, entries };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : String(err),
      path: target,
      home,
      entries: [],
    };
  }
}

async function listRemoteDir(
  backend: Backend,
  dirPath?: string
): Promise<FsListResult> {
  const target = (dirPath?.trim() || "~").replace(/\n/g, "") || "~";
  const quoted = `'${target.replace(/'/g, `'\"'\"'`)}'`;
  // Marker-based ls: works without python. Reuses SSH ControlMaster from the live tab.
  // Plain shell (no TTY/login rc): color/aliases must not pollute parsed names.
  const command =
    `cd -- ${quoted} 2>/dev/null || exit 41; ` +
    `printf 'CTPWD:%s\\n' "$(pwd -P 2>/dev/null || pwd)"; ` +
    `printf 'CTHOME:%s\\n' "$HOME"; ` +
    `export LC_ALL=C.UTF-8 LANG=C.UTF-8 2>/dev/null || export LC_ALL=en_US.UTF-8 LANG=en_US.UTF-8 2>/dev/null || true; ` +
    `ls -1AF --color=never 2>/dev/null || ls -1Ap --color=never 2>/dev/null || ls -1A`;
  try {
    const result = await backend.exec(command, {
      cwd: "~",
      timeoutMs: 12_000,
      shell: "plain",
    });
    const text = result.stdout || "";
    const errText = (result.stderr || "").trim();
    if (result.timedOut) {
      return { error: "Listing timed out", path: target, entries: [] };
    }
    if (result.exitCode === 41 || /exit 41/.test(errText)) {
      return { error: `Cannot open ${target}`, path: target, entries: [] };
    }
    // CTPWD/CTHOME markers alone mean ls produced nothing — treat like empty
    // stdout when the remote command failed (avoid a false "Empty" row).
    const listingBody = text
      .split(/\r?\n/)
      .filter((l) => l && !l.startsWith("CTPWD:") && !l.startsWith("CTHOME:"))
      .join("\n")
      .trim();
    if (
      !listingBody &&
      (result.exitCode == null ||
        result.exitCode !== 0 ||
        /Permission denied|Connection refused|Connection reset|Broken pipe|No such file/i.test(
          errText
        ))
    ) {
      let error =
        errText ||
        (process.platform === "win32"
          ? "SSH listing failed — save the host password in Drift (Windows cannot reuse the terminal login)"
          : "SSH listing failed — keep the session connected (password sessions need the live tab)");
      if (
        process.platform === "win32" &&
        /Permission denied/i.test(error) &&
        backend.target.kind === "ssh" &&
        !("authPassword" in backend && (backend as SshPtyBackend).authPassword) &&
        !(backend as SshPtyBackend).session.identityFile?.trim()
      ) {
        error +=
          " — save the SSH password for this host in Drift (Edit → Password)";
      }
      return { error, path: target, entries: [] };
    }
    return parseRemoteLs(text, target);
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : String(err),
      path: target,
      entries: [],
    };
  }
}

function parseRemoteLs(text: string, fallbackPath: string): FsListResult {
  const lines = stripAnsi(text).split(/\r?\n/);
  let abs = fallbackPath;
  let home: string | undefined;
  const names: string[] = [];
  for (const line of lines) {
    const cleaned = line.replace(/\r/g, "").trimEnd();
    if (cleaned.startsWith("CTPWD:")) {
      abs = cleaned.slice(6).trim() || abs;
      continue;
    }
    if (cleaned.startsWith("CTHOME:")) {
      home = cleaned.slice(7).trim() || undefined;
      continue;
    }
    if (!cleaned || cleaned === "." || cleaned === "..") continue;
    // Drop shell noise / prompts that may leak into stdout.
    if (/^\S+@\S+[:#]/.test(cleaned)) continue;
    names.push(cleaned);
  }
  const entries: FsListEntry[] = [];
  for (const raw of names) {
    const isDir = raw.endsWith("/");
    // ls -F marks: / dir, * exec, @ symlink, = socket, | fifo
    const name = (isDir ? raw.slice(0, -1) : raw).replace(/[*@=|]$/, "");
    if (!name || name === "." || name === "..") continue;
    const nfcName = (() => {
      try {
        return name.normalize("NFC");
      } catch {
        return name;
      }
    })();
    const full = abs.endsWith("/") ? `${abs}${nfcName}` : `${abs}/${nfcName}`;
    entries.push({
      name: nfcName,
      path: full,
      kind: isDir ? "dir" : "file",
    });
  }
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
  return { path: abs, home, entries };
}

function registerIpc(): void {
  ipcMain.handle("sessions:list", async () => sessionStore.list());

  ipcMain.handle(
    "sessions:save",
    async (
      _e,
      input: Omit<SavedSession, "id" | "createdAt" | "updatedAt"> & {
        id?: string;
      }
    ) => sessionStore.upsert(input)
  );

  ipcMain.handle("sessions:delete", async (_e, id: string) => {
    const ok = await sessionStore.remove(id);
    if (ok && typeof id === "string") await clearSshPassword(id);
    return ok;
  });

  ipcMain.handle("sessions:import-ssh-config", async () => {
    const configPath = path.join(os.homedir(), ".ssh", "config");
    let content = "";
    try {
      content = await readFile(configPath, "utf8");
    } catch {
      return {
        sessions: sessionStore.list(),
        created: 0,
        updated: 0,
        found: 0,
        missingConfig: true as const,
      };
    }
    const parsed = parseSshConfig(content);
    let created = 0;
    let updated = 0;
    for (const item of parsed) {
      const name = item.sshConfigHost;
      const existing = sessionStore
        .list()
        .find((s) => s.sshConfigHost === name);
      await sessionStore.upsert({
        id: existing?.id,
        name,
        host: item.host,
        user: item.user || os.userInfo().username,
        port: item.port,
        identityFile: item.identityFile,
        proxyJump: item.proxyJump,
        sshConfigHost: item.sshConfigHost,
        // Keep Drift-only fields — refresh syncs config, not board grouping.
        folder: existing?.folder,
        startDir: existing?.startDir,
        authorizedKeyIdentity: existing?.authorizedKeyIdentity,
      });
      if (existing) updated += 1;
      else created += 1;
    }
    return {
      sessions: sessionStore.list(),
      created,
      updated,
      found: parsed.length,
      missingConfig: false as const,
    };
  });

  /** Phase 1: allocate a tab id so the renderer can mount/fit xterm first. */
  ipcMain.handle("term:create-local-tab", async () => {
    const tabId = newId();
    const title = "Local";
    tabs.set(tabId, {
      id: tabId,
      title,
      backend: null,
      ready: false,
      buffer: [],
    });
    return { tabId, title };
  });

  /** Phase 2: start the PTY only after xterm reports final cols/rows. */
  ipcMain.handle(
    "term:start-local",
    async (
      _e,
      payload: { tabId: string; cols: number; rows: number; cwd?: string }
    ) => {
      const tab = tabs.get(payload.tabId);
      if (!tab) return { error: "Tab not found" };
      if (tab.backend) return { ok: true as const };
      try {
        const cols = Math.max(2, Math.floor(payload.cols));
        const rows = Math.max(1, Math.floor(payload.rows));
        const cwd =
          typeof payload.cwd === "string" && payload.cwd.trim()
            ? payload.cwd.trim()
            : undefined;
        const backend = createLocalPty(localPtyOpts({ cols, rows, cwd }));
        tab.backend = backend;
        tab.lastCols = cols;
        tab.lastRows = rows;
        if (cwd) tab.lastCwd = cwd;
        attachBackend(tab.id, backend);
        return { ok: true as const };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  ipcMain.handle(
    "term:open-local",
    async (_e, size?: { cols?: number; rows?: number }) => {
      try {
        const cols = Math.max(2, Math.floor(size?.cols ?? 120));
        const rows = Math.max(1, Math.floor(size?.rows ?? 30));
        const backend = createLocalPty(localPtyOpts({ cols, rows }));
        const tabId = newId();
        const title = "Local";
        tabs.set(tabId, {
          id: tabId,
          title,
          backend,
          ready: false,
          buffer: [],
          lastCols: cols,
          lastRows: rows,
        });
        attachBackend(tabId, backend);
        return { tabId, title };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  ipcMain.handle(
    "term:open-ssh",
    async (
      _e,
      sessionId: string,
      size?: { cols?: number; rows?: number }
    ) => {
      const session = sessionStore.get(sessionId);
      if (!session) return { error: "Session not found" };
      try {
        const cols = Math.max(2, Math.floor(size?.cols ?? 120));
        const rows = Math.max(1, Math.floor(size?.rows ?? 30));
        // Always load a saved password. On Windows there is no ControlMaster, so
        // metrics/files exec need ASKPASS even when an IdentityFile is set.
        const password = await loadSshPassword(session.id);
        const backend = createSshPty(session, {
          cols,
          rows,
          password: password || undefined,
        });
        const tabId = newId();
        const title = session.name;
        tabs.set(tabId, {
          id: tabId,
          title,
          backend,
          ready: false,
          buffer: [],
          lastCols: cols,
          lastRows: rows,
        });
        attachBackend(tabId, backend);
        return {
          tabId,
          title,
          kind: "ssh" as const,
          label: `${session.user}@${session.host}`,
        };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  ipcMain.handle("term:close", async (_e, tabId: string) => {
    const tab = tabs.get(tabId);
    if (!tab) return;
    tab.unsub?.();
    tab.unsubExit?.();
    await tab.backend?.dispose();
    tabs.delete(tabId);
    remoteMetricsCache.delete(tabId);
    unregisterClaudeByTab(tabId);
  });

  // macOS privacy permissions the screen_* tools depend on (Screen Recording, Accessibility).
  const permissionStatus = () => ({
    supported: process.platform === "darwin",
    screen: process.platform === "darwin" && systemPreferences.getMediaAccessStatus("screen") === "granted",
    accessibility: process.platform === "darwin" && systemPreferences.isTrustedAccessibilityClient(false),
  });
  ipcMain.handle("permissions:status", () => permissionStatus());
  ipcMain.handle("permissions:request", async (_e, kind: unknown) => {
    if (process.platform !== "darwin") return permissionStatus();
    if (kind === "accessibility") {
      // Registers Drift in the list and shows the system prompt.
      systemPreferences.isTrustedAccessibilityClient(true);
      await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility");
    } else if (kind === "screen") {
      // A capture attempt makes macOS add Drift to the Screen Recording list.
      await desktopCapturer
        .getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } })
        .catch(() => undefined);
      await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
    }
    return permissionStatus();
  });
  // Finding a CLI needs the login PATH; asked for too early it would freeze the app.
  ipcMain.handle("claude:detect", async () => {
    await warmLoginPath();
    return ensureClaudeHost().detectClaudeCli();
  });
  ipcMain.handle("accounts:status", async () => {
    await warmLoginPath();
    const env = localShellEnv();
    const claude = async (): Promise<AccountStatus> => {
      const cli = ensureClaudeHost().detectClaudeCli();
      // The bundled copy is not the `claude` the user's terminal would sign in.
      if (!cli.ok || cli.source === "bundled") return { installed: false };
      return parseClaudeStatus((await runStatus(cli.path, ["auth", "status", "--json"], env)).stdout);
    };
    const codex = async (): Promise<AccountStatus> => {
      const cli = detectAgentCli("codex", env);
      if (!cli.ok) return { installed: false };
      const out = await runStatus(cli.path, ["login", "status"], env);
      return parseCodexStatus(`${out.stdout}\n${out.stderr}`);
    };
    const [c, x] = await Promise.all([claude(), codex()]);
    return { claude: c, codex: x };
  });

  ipcMain.handle("codex:usage", async () => readCodexUsage().catch(() => null));
  ipcMain.handle("agent:detect", async (_e, agent: unknown) => {
    if (!isAgentKind(agent)) return { ok: false as const, error: "unknown agent", install: "" };
    await warmLoginPath();
    return detectAgentCli(agent, localShellEnv());
  });
  ipcMain.handle("claude:models", () => warmLoginPath().then(() => claudeModels.get()));
  ipcMain.handle("codex:models", () => warmLoginPath().then(() => codexModels.get()));
  ipcMain.handle("gemini:models", () => warmLoginPath().then(() => geminiModels.get()));
  ipcMain.handle("claude:get-usage-cache", async () => loadClaudeUsageCache());

  ipcMain.handle(
    "claude:open",
    async (
      _e,
      payload: {
        cwd: string;
        cardId?: string;
        sessionId?: string;
        title?: string;
        cols?: number;
        rows?: number;
        initialPrompt?: string;
        addDirs?: string[];
        readDirs?: string[];
        subagentBrief?: string;
        readOnly?: boolean;
        agent?: string;
        agentModel?: string;
      }
    ) => {
      const host = ensureClaudeHost();
      const agent = isAgentKind(payload.agent) ? payload.agent : undefined;
      await host.startServer();
      const cardId =
        typeof payload.cardId === "string" && payload.cardId.trim()
          ? payload.cardId.trim()
          : newId();
      const cols = Math.max(2, Math.floor(payload.cols ?? 120));
      const rows = Math.max(1, Math.floor(payload.rows ?? 30));
      const opened = await host.openSession({
        cardId,
        cwd: payload.cwd,
        sessionId: payload.sessionId,
        cols,
        rows,
        initialPrompt:
          typeof payload.initialPrompt === "string" ? payload.initialPrompt : undefined,
        subagentBrief:
          typeof payload.subagentBrief === "string" ? payload.subagentBrief : undefined,
        readDirs: Array.isArray(payload.readDirs)
          ? payload.readDirs.filter((d): d is string => typeof d === "string")
          : undefined,
        addDirs: Array.isArray(payload.addDirs)
          ? payload.addDirs.filter((d): d is string => typeof d === "string")
          : undefined,
        readOnly: payload.readOnly === true,
        agent,
        agentModel: typeof payload.agentModel === "string" ? payload.agentModel : undefined,
      });
      if (!opened.ok) return { error: opened.error };
      const title =
        (typeof payload.title === "string" && payload.title.trim()) ||
        path.basename(payload.cwd) ||
        (agent ? AGENT_LABEL[agent] : "Claude");
      tabs.set(opened.tabId, {
        id: opened.tabId,
        title,
        backend: opened.backend,
        ready: false,
        buffer: [],
        lastCols: cols,
        lastRows: rows,
        lastCwd: path.resolve(payload.cwd),
      });
      attachBackend(opened.tabId, opened.backend);
      const record: ClaudeSessionRecord = {
        cardId,
        tabId: opened.tabId,
        title,
        cwd: path.resolve(payload.cwd),
        sessionId: opened.sessionId,
        status: "idle",
        ...(agent ? { agent } : {}),
      };
      claudeSessions.set(cardId, record);
      claudeTabToCard.set(opened.tabId, cardId);
      remote?.changed();
      return {
        tabId: opened.tabId,
        cardId,
        sessionId: opened.sessionId,
        title,
        cwd: record.cwd,
      };
    }
  );

  ipcMain.handle("claude:prompt-answer", (_e, id: string, answer: ClaudePromptAnswer) =>
    ensureClaudeHost().prompts.answer(id, answer)
  );
  ipcMain.handle("claude:chat", (_e, cardId: string, sessionId: string, rev: string, agent?: "codex" | "gemini", pages?: number) =>
    readClaudeChat(claudeLiveSessions.get(cardId) ?? sessionId, rev, agent, cardId, pages)
  );
  ipcMain.handle("claude:commands", (_e, cwd: string) => {
    if (typeof cwd !== "string" || !path.isAbsolute(cwd) || !existsSync(cwd)) return [];
    let list = claudeCommandCache.get(cwd);
    if (!list) {
      list = queryClaudeCliCommands(cwd);
      claudeCommandCache.set(cwd, list);
      // A failed lookup is asked again next time.
      void list.then((found) => !found.length && claudeCommandCache.delete(cwd));
    }
    return list;
  });
  ipcMain.handle("claude:prompt-dismiss", (_e, cardId: string) =>
    ensureClaudeHost().prompts.dismissCard(cardId)
  );

  ipcMain.handle(
    "claude:next-feedback",
    async (
      _e,
      input: {
        cardId: string;
        flowId: string;
        stage: "test" | "deploy" | "verify";
        action: "accept" | "dismiss";
      }
    ) => {
      if (!input || typeof input.cardId !== "string" || typeof input.flowId !== "string") return;
      await nextSteps.feedback(input);
    }
  );

  ipcMain.handle(
    "claude:update-session",
    async (
      _e,
      payload: {
        cardId: string;
        title?: string;
        status?: ClaudeAgentStatus;
        local?: boolean;
      }
    ) => {
      const rec = claudeSessions.get(payload.cardId);
      if (!rec) return { ok: false as const };
      if (typeof payload.title === "string" && payload.title.trim()) {
        rec.title = payload.title.trim();
      }
      if (payload.status) {
        rec.status = payload.status;
        if (payload.local) claudeHost?.noteStatus(payload.cardId, payload.status);
      }
      remote?.changed();
      return { ok: true as const };
    }
  );

  ipcMain.handle(
    "claude:list-projects",
    async (_e, payload?: { extraCwds?: string[] }) => {
      const extra = Array.isArray(payload?.extraCwds)
        ? payload!.extraCwds!.filter((p): p is string => typeof p === "string")
        : [...claudeSessions.values()].map((s) => s.cwd);
      const folders = await listClaudeProjectFolders(extra);
      return { folders };
    }
  );

  ipcMain.handle(
    "git:graph",
    async (_e, payload?: { repo?: unknown; scope?: unknown; limit?: unknown }) => {
      const repo = typeof payload?.repo === "string" ? payload.repo : "";
      if (!repo) return { error: "Repository path is required" };
      const scope = payload?.scope === "all" ? "all" : "main";
      const limit =
        typeof payload?.limit === "number" && payload.limit > 0
          ? Math.min(Math.floor(payload.limit), 5000)
          : 400;
      return readGitGraph(repo, scope, limit);
    }
  );

  const str = (v: unknown) => (typeof v === "string" ? v : "");
  ipcMain.handle("git:peek", async (_e, p?: { repo?: unknown }) => {
    const repo = str(p?.repo);
    if (!repo) return null;
    const peek = await readGitPeek(repo);
    const prs = peek.branch ? await readBranchPrs(repo).catch(() => null) : null;
    return { ...peek, pr: (peek.branch && prs?.[peek.branch]) || null };
  });
  ipcMain.handle("git:prs", async (_e, p?: { repo?: unknown; force?: unknown }) => {
    if (!str(p?.repo)) return null;
    return readBranchPrs(str(p?.repo), { force: p?.force === true });
  });
  ipcMain.handle("git:commit", async (_e, p?: { repo?: unknown; hash?: unknown }) => {
    if (!str(p?.repo) || !str(p?.hash)) return { error: "Repository and commit are required" };
    return readCommit(str(p?.repo), str(p?.hash));
  });
  ipcMain.handle(
    "git:file-diff",
    async (_e, p?: { repo?: unknown; hash?: unknown; path?: unknown; oldPath?: unknown }) => {
      if (!str(p?.repo) || !str(p?.hash) || !str(p?.path)) return { error: "Missing file" };
      return readFileDiff(str(p?.repo), str(p?.hash), str(p?.path), str(p?.oldPath) || undefined);
    }
  );
  ipcMain.handle(
    "git:commit-session",
    async (_e, p?: { hash?: unknown; subject?: unknown; at?: unknown; paths?: unknown }) => {
      const paths = Array.isArray(p?.paths) ? p!.paths!.filter((x): x is string => typeof x === "string") : [];
      if (!str(p?.hash) || !paths.length) return null;
      return findCommitSession({
        hash: str(p?.hash),
        subject: str(p?.subject),
        at: typeof p?.at === "number" ? p.at : 0,
        paths,
      });
    }
  );

  ipcMain.handle("git:changes", async (_e, p?: { repo?: unknown }) => {
    if (!str(p?.repo)) return { repo: false };
    return readChanges(str(p?.repo));
  });
  ipcMain.handle("git:stage", async (_e, p?: { repo?: unknown; paths?: unknown; unstage?: unknown }) => {
    const paths = safePaths(p?.paths);
    if (!str(p?.repo) || !paths) return { error: "Missing file" };
    return p?.unstage === true ? unstagePaths(str(p?.repo), paths) : stagePaths(str(p?.repo), paths);
  });
  ipcMain.handle("git:discard", async (_e, p?: { repo?: unknown; paths?: unknown }) => {
    const paths = safePaths(p?.paths);
    if (!str(p?.repo) || !paths) return { error: "Missing file" };
    return discardPaths(str(p?.repo), paths);
  });
  ipcMain.handle("git:commit-staged", async (_e, p?: { repo?: unknown; message?: unknown }) => {
    if (!str(p?.repo) || !commitMessageOk(p?.message)) return { error: "Message is required" };
    return commitStaged(str(p?.repo), p.message);
  });
  ipcMain.handle("git:change-diff", async (_e, p?: { repo?: unknown; path?: unknown; side?: unknown; untracked?: unknown }) => {
    const paths = safePaths([p?.path]);
    if (!str(p?.repo) || !paths) return { error: "Missing file" };
    return readChangeDiff(str(p?.repo), paths[0], p?.side === "staged" ? "staged" : "unstaged", p?.untracked === true);
  });
  ipcMain.handle("git:resolve-file", async (_e, p?: { repo?: unknown; path?: unknown; side?: unknown }) => {
    const paths = safePaths([p?.path]);
    if (!str(p?.repo) || !paths) return { error: "Missing file" };
    return resolveConflictFile(str(p?.repo), paths[0], p?.side === "incoming" ? "incoming" : "current");
  });
  ipcMain.handle("git:merge-abort", async (_e, p?: { repo?: unknown }) => {
    if (!str(p?.repo)) return { error: "Repository path is required" };
    return abortMerge(str(p?.repo));
  });
  ipcMain.handle("git:resolve-ai", async (_e, p?: Record<string, unknown>) => {
    const paths = safePaths([p?.path]);
    if (!str(p?.repo) || !paths) return { error: "Missing file" };
    return resolveConflictWithAI({
      repo: str(p?.repo),
      path: paths[0],
      currentLabel: str(p?.currentLabel),
      incomingLabel: str(p?.incomingLabel),
      current: typeof p?.current === "string" ? p.current : "",
      incoming: typeof p?.incoming === "string" ? p.incoming : "",
      before: typeof p?.before === "string" ? p.before : "",
      after: typeof p?.after === "string" ? p.after : "",
    });
  });
  ipcMain.handle("git:suggest-message", async (_e, p?: { repo?: unknown }) => {
    if (!str(p?.repo)) return { error: "Repository path is required" };
    return generateMessage(str(p?.repo));
  });

  ipcMain.handle("claude:list-transcripts", async () => {
    const onBoard = new Set(
      [...claudeSessions.values()].map((s) => s.sessionId.toLowerCase())
    );
    const sessions = [
      ...listClaudeTranscripts().map((s) => ({ ...s, agent: "claude" as const })),
      ...listCodexTranscripts(),
      ...listGeminiTranscripts(),
    ].map((s) => ({
      ...s,
      onBoard: onBoard.has(s.id.toLowerCase()),
    }));
    return { sessions };
  });

  ipcMain.handle(
    "claude:delete-transcript",
    async (_e, sessionId: string, agent?: unknown) => {
      if (typeof sessionId !== "string" || !sessionId.trim()) {
        return { error: "Session id is required" };
      }
      const id = sessionId.trim();
      const onBoard = [...claudeSessions.values()].some(
        (s) => s.sessionId.toLowerCase() === id.toLowerCase()
      );
      if (onBoard) {
        return {
          error:
            "This session is open on the board. Close the Claude card first.",
        };
      }
      if (isAgentKind(agent)) return deleteAgentTranscript(agent, id);
      return deleteClaudeTranscript(id);
    }
  );

  ipcMain.handle("pipeline:list", async () => listPipelineRuns());
  ipcMain.handle(
    "pipeline:create",
    async (_e, input: { sourcePath: string; cwd: string | null }) => {
      try {
        return { run: await createPipelineRun(input) };
      } catch (err) {
        return { error: err instanceof Error ? err.message : String(err) };
      }
    }
  );
  ipcMain.handle("pipeline:save", async (_e, run: PipelineRun) =>
    savePipelineRun(run)
  );
  ipcMain.handle("pipeline:delete", async (_e, id: string) =>
    deletePipelineRun(id)
  );
  ipcMain.handle(
    "pipeline:output-info",
    async (_e, input: { id: string; key: PipelineStageKey }) =>
      pipelineOutputInfo(input.id, input.key)
  );
  ipcMain.handle(
    "pipeline:export",
    async (_e, input: { id: string; destDir: string }) =>
      exportPipelinePlan(input.id, input.destDir)
  );
  ipcMain.handle("pipeline:pick-spec", async () => {
    const opts = {
      title: "기획서 선택",
      properties: ["openFile"] as Array<"openFile">,
      filters: [
        { name: "기획서", extensions: ["pdf", "md", "txt", "markdown", "html", "docx"] },
        { name: "All files", extensions: ["*"] },
      ],
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, opts)
      : await dialog.showOpenDialog(opts);
    return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
  });

  ipcMain.handle("claude:mcp-config", async (_e, cwd: unknown) =>
    listMcpConfig(typeof cwd === "string" && cwd.trim() ? cwd.trim() : null)
  );
  ipcMain.handle("claude:mcp-health", async (_e, cwd: unknown) =>
    checkMcpHealth(typeof cwd === "string" && cwd.trim() ? cwd.trim() : null)
  );
  for (const action of ["login", "logout"] as const) {
    ipcMain.handle(`claude:mcp-${action}`, async (_e, cwd: unknown, name: unknown) =>
      runMcpAuth(
        typeof cwd === "string" && cwd.trim() ? cwd.trim() : null,
        action,
        typeof name === "string" ? name : ""
      )
    );
  }

  ipcMain.handle(
    "claude:forget-project",
    async (_e, folderPath: string) => {
      if (typeof folderPath !== "string" || !folderPath.trim()) {
        return { error: "Folder path is required" };
      }
      return forgetClaudeProject(folderPath.trim());
    }
  );

  ipcMain.handle(
    "git:resolve-root",
    async (_e, cwd: string) => {
      if (typeof cwd !== "string" || !cwd.trim()) {
        return { root: null as string | null };
      }
      return { root: await resolveGitRoot(cwd.trim()) };
    }
  );

  ipcMain.handle(
    "git:branches",
    async (_e, repo: string) => {
      if (typeof repo !== "string" || !repo.trim()) {
        return { branches: [] as string[], current: null as string | null };
      }
      return listLocalBranches(repo.trim());
    }
  );

  ipcMain.handle(
    "git:worktree-preview",
    async (_e, payload: { repo: string; branch: string }) => {
      const repo = typeof payload?.repo === "string" ? payload.repo.trim() : "";
      const branch =
        typeof payload?.branch === "string" ? payload.branch : "";
      if (!repo) return { error: "Repository path is required" };
      const root = (await resolveGitRoot(repo)) || repo;
      return previewWorktreePath(root, branch);
    }
  );

  ipcMain.handle(
    "git:worktree-add",
    async (
      _e,
      payload: { repo: string; branch: string; baseRef?: string }
    ) => {
      const repo = typeof payload?.repo === "string" ? payload.repo.trim() : "";
      const branch =
        typeof payload?.branch === "string" ? payload.branch : "";
      const baseRef =
        typeof payload?.baseRef === "string" ? payload.baseRef : undefined;
      if (!repo) return { error: "Repository path is required" };
      return addWorktree(repo, branch, baseRef);
    }
  );

  ipcMain.handle(
    "git:worktree-remove",
    async (_e, worktreePath: string) => {
      if (typeof worktreePath !== "string" || !worktreePath.trim()) {
        return { error: "Path is required" };
      }
      return removeWorktree(worktreePath.trim());
    }
  );

  /** True when the local shell PTY has a child process (a command is running). */
  ipcMain.handle("term:is-busy", async (_e, tabId: string) => {
    const tab = tabs.get(tabId);
    if (!tab?.backend) return false;
    const backend = tab.backend as LocalPtyBackend | SshPtyBackend;
    if (!("pid" in backend) || typeof backend.pid !== "number") return false;
    return localShellHasChildren(backend.pid);
  });

  ipcMain.handle("term:ready", async (_e, tabId: string) => {
    const tab = tabs.get(tabId);
    if (!tab) return;
    tab.ready = true;
    const pending = tab.buffer.splice(0);
    for (const data of pending) {
      consumeOsc7(tab, data);
      sendToWindow("term:data", { tabId, data });
    }
    void pollTabCwd(tabId);
  });

  // One-way channel: keystrokes must not wait on invoke round-trips.
  ipcMain.on(
    "term:write",
    (_e, payload: { tabId?: string; data?: string }) => {
      if (!payload || typeof payload.tabId !== "string") return;
      if (typeof payload.data !== "string" || !payload.data) return;
      const tab = tabs.get(payload.tabId);
      if (!tab?.backend) return;
      tab.backend.write(payload.data);
      // After Enter / cd, refresh local cwd quickly.
      if (payload.data.includes("\n") || payload.data.includes("\r")) {
        setTimeout(() => void pollTabCwd(payload.tabId!), 120);
        setTimeout(() => void pollTabCwd(payload.tabId!), 400);
      }
    }
  );

  ipcMain.handle("term:get-cwd", async (_e, tabId: string) => {
    const tab = tabs.get(tabId);
    if (!tab) return { cwd: null as string | null };
    if (!tab.backend) return { cwd: tab.lastCwd ?? null };
    // Always refresh when asked — callers (e.g. Open in Cursor) need the live path.
    if (tab.backend.target.kind === "local") {
      try {
        const cwd = await tab.backend.getCwd();
        if (cwd) {
          emitTabCwd(tabId, cwd);
          return { cwd };
        }
      } catch {
        /* fall through to cache */
      }
    }
    if (tab.lastCwd) return { cwd: tab.lastCwd };
    try {
      const cwd = await tab.backend.getCwd();
      if (cwd) emitTabCwd(tabId, cwd);
      return { cwd };
    } catch {
      return { cwd: null as string | null };
    }
  });

  ipcMain.handle(
    "term:resize",
    async (_e, payload: { tabId: string; cols: number; rows: number }) => {
      const tab = tabs.get(payload.tabId);
      if (!tab?.backend) return;
      const cols = Math.max(2, Math.floor(payload.cols));
      const rows = Math.max(1, Math.floor(payload.rows));
      // Avoid redundant SIGWINCH — mid-line resize wipes powerline prompts.
      if (tab.lastCols === cols && tab.lastRows === rows) return;
      tab.lastCols = cols;
      tab.lastRows = rows;
      tab.backend.resize(cols, rows);
      remote?.resized(payload.tabId, cols, rows);
    }
  );

  ipcMain.handle("remote:status", () => remote?.status());
  ipcMain.handle("remote:set-looks", (_e, looks: Record<string, string>) => {
    crewLooks = looks;
    remote?.changed();
  });
  ipcMain.handle("remote:set-enabled", (_e, enabled: unknown) => remote?.setEnabled(enabled === true));
  ipcMain.handle("remote:set-push", (_e, on: unknown) => remote?.setPush(on === true));
  ipcMain.handle("remote:pair", async () => {
    const url = remote?.pairingUrl();
    return url ? { url, qr: await QRCode.toDataURL(url, { margin: 2, width: 440 }) } : null;
  });
  ipcMain.handle("remote:cancel-pair", () => remote?.cancelPairing());
  ipcMain.handle("remote:set-device-notify", (_e, id: unknown, on: unknown) => remote?.setDeviceNotify(String(id), on === true));
  ipcMain.handle("remote:test-notify", (_e, id: unknown) => remote?.testNotify(String(id)) ?? false);
  ipcMain.handle("remote:revoke", (_e, id: unknown) => remote?.revoke(String(id)));

  ipcMain.handle("settings:get", async () => {
    // First thing the window asks for: what follows needs the login PATH, and
    // waiting here keeps the splash alive while a slow shell starts.
    await warmLoginPath();
    return appSettings;
  });

  ipcMain.handle("board:get", async () => {
    const board = await readJsonSafe(boardPath(), (v) => !!v && typeof v === "object");
    return board ?? { cards: [], camera: { x: 0, y: 0, zoom: 1 } };
  });

  ipcMain.handle("board:save", async (_e, state: unknown) => {
    await mkdir(dataDir(), { recursive: true });
    await writeFileAtomic(boardPath(), JSON.stringify(state, null, 2));
    return { ok: true as const };
  });

  ipcMain.handle("flows:list", async () => flowsStore.list());
  ipcMain.handle("flows:get", async (_e, id: string) => flowsStore.get(id));
  ipcMain.handle(
    "flows:upsert",
    async (
      _e,
      input: {
        id?: string;
        name: string;
        steps: FlowStep[];
        folder?: string | null;
        tags?: string[] | null;
      }
    ) => flowsStore.upsert(input)
  );
  ipcMain.handle("flows:tags", async () => flowsStore.listTags());
  ipcMain.handle(
    "flows:tag-save",
    async (_e, p?: { id?: unknown; name?: unknown; color?: unknown }) =>
      flowsStore.saveTag({
        id: typeof p?.id === "string" && p.id ? p.id : undefined,
        name: typeof p?.name === "string" ? p.name : "",
        color: typeof p?.color === "string" ? p.color : undefined,
      })
  );
  ipcMain.handle("flows:tag-delete", async (_e, id: unknown) => ({
    ok: typeof id === "string" && id ? await flowsStore.deleteTag(id) : false,
  }));
  ipcMain.handle(
    "flows:set-tags",
    async (_e, p?: { flowId?: unknown; tags?: unknown }) =>
      typeof p?.flowId === "string" && p.flowId
        ? flowsStore.setFlowTags(p.flowId, p.tags)
        : null
  );
  ipcMain.handle(
    "flows:export-text",
    async (_e, ref: string | { name: string; steps: FlowStep[] }) => {
      // A draft (from the flow editor) is copied as-is, unsaved edits included.
      const flow =
        typeof ref === "string"
          ? await flowsStore.get(ref)
          : ref && Array.isArray(ref.steps)
            ? { id: "", name: String(ref.name ?? ""), steps: ref.steps, createdAt: "", updatedAt: "" }
            : null;
      if (!flow) return null;
      return encodeFlowShare(flow, await sessionStore.list());
    }
  );
  ipcMain.handle("flows:import-text", async (_e, text: string) => {
    const decoded = decodeFlowShare(
      typeof text === "string" ? text : "",
      await sessionStore.list(),
      newId
    );
    if (!decoded) return { error: "not-a-flow" as const };
    const flow = await flowsStore.upsert({
      name: decoded.name,
      steps: decoded.steps,
    });
    return { flow, missingSessions: decoded.missingSessions };
  });
  ipcMain.handle("flows:delete", async (_e, id: string) => {
    const ok = await flowsStore.remove(id);
    return { ok };
  });
  ipcMain.handle(
    "flows:run",
    async (_e, input: { flowId: string; cardId?: string }) =>
      flowRunner.start(input)
  );
  ipcMain.handle(
    "flows:approve",
    async (_e, input: { runId: string; stepId: string }) =>
      flowRunner.approve(input.runId, input.stepId)
  );
  ipcMain.handle("flows:abort", async (_e, runId?: string) =>
    flowRunner.abort(runId)
  );
  ipcMain.handle(
    "flows:stdin",
    async (_e, input: { runId: string; data: string }) =>
      flowRunner.writeStdin(input.runId, input.data ?? "")
  );

  ipcMain.handle("settings:set-locale", async (_e, locale: AppLocale) => {
    await saveSettings({
      ...appSettings,
      locale: normalizeLocale(locale),
    });
    return appSettings;
  });

  ipcMain.handle(
    "settings:set-local-shell",
    async (_e, shell: LocalShellId) => {
      await saveSettings({
        ...appSettings,
        localShell: normalizeLocalShell(shell),
      });
      return appSettings;
    }
  );

  ipcMain.handle(
    "settings:set-board-size",
    async (_e, boardSize: BoardSizeId) => {
      await saveSettings({
        ...appSettings,
        boardSize: normalizeBoardSize(boardSize),
      });
      return appSettings;
    }
  );

  ipcMain.handle(
    "settings:set-christmas-theme",
    async (_e, enabled: unknown) => {
      const on = enabled === true;
      await saveSettings({
        ...appSettings,
        christmasTheme: on,
        autumnTheme: on ? false : appSettings.autumnTheme,
        sakuraTheme: on ? false : appSettings.sakuraTheme,
        rainTheme: on ? false : appSettings.rainTheme,
        firefliesTheme: on ? false : appSettings.firefliesTheme,
      });
      return appSettings;
    }
  );

  ipcMain.handle(
    "settings:set-christmas-snow",
    async (
      _e,
      patch: {
        amount?: unknown;
        speed?: unknown;
        smooth?: unknown;
      }
    ) => {
      await saveSettings({
        ...appSettings,
        christmasSnowAmount:
          patch?.amount === undefined
            ? appSettings.christmasSnowAmount
            : clampUnit(patch.amount, appSettings.christmasSnowAmount),
        christmasSnowSpeed:
          patch?.speed === undefined
            ? appSettings.christmasSnowSpeed
            : clampUnit(patch.speed, appSettings.christmasSnowSpeed),
        christmasSnowSmooth:
          patch?.smooth === undefined
            ? appSettings.christmasSnowSmooth
            : patch.smooth === true,
      });
      return appSettings;
    }
  );

  ipcMain.handle(
    "settings:set-autumn-theme",
    async (_e, enabled: unknown) => {
      const on = enabled === true;
      await saveSettings({
        ...appSettings,
        autumnTheme: on,
        christmasTheme: on ? false : appSettings.christmasTheme,
        sakuraTheme: on ? false : appSettings.sakuraTheme,
        rainTheme: on ? false : appSettings.rainTheme,
        firefliesTheme: on ? false : appSettings.firefliesTheme,
      });
      return appSettings;
    }
  );

  ipcMain.handle(
    "settings:set-autumn-leaves",
    async (
      _e,
      patch: {
        amount?: unknown;
        speed?: unknown;
      }
    ) => {
      await saveSettings({
        ...appSettings,
        autumnLeafAmount:
          patch?.amount === undefined
            ? appSettings.autumnLeafAmount
            : clampUnit(patch.amount, appSettings.autumnLeafAmount),
        autumnLeafSpeed:
          patch?.speed === undefined
            ? appSettings.autumnLeafSpeed
            : clampUnit(patch.speed, appSettings.autumnLeafSpeed),
      });
      return appSettings;
    }
  );

  ipcMain.handle(
    "settings:set-sakura-theme",
    async (_e, enabled: unknown) => {
      const on = enabled === true;
      await saveSettings({
        ...appSettings,
        sakuraTheme: on,
        christmasTheme: on ? false : appSettings.christmasTheme,
        autumnTheme: on ? false : appSettings.autumnTheme,
        rainTheme: on ? false : appSettings.rainTheme,
        firefliesTheme: on ? false : appSettings.firefliesTheme,
      });
      return appSettings;
    }
  );

  ipcMain.handle(
    "settings:set-sakura-petals",
    async (
      _e,
      patch: {
        amount?: unknown;
        speed?: unknown;
      }
    ) => {
      await saveSettings({
        ...appSettings,
        sakuraPetalAmount:
          patch?.amount === undefined
            ? appSettings.sakuraPetalAmount
            : clampUnit(patch.amount, appSettings.sakuraPetalAmount),
        sakuraPetalSpeed:
          patch?.speed === undefined
            ? appSettings.sakuraPetalSpeed
            : clampUnit(patch.speed, appSettings.sakuraPetalSpeed),
      });
      return appSettings;
    }
  );

  ipcMain.handle(
    "settings:set-rain-theme",
    async (_e, enabled: unknown) => {
      const on = enabled === true;
      await saveSettings({
        ...appSettings,
        rainTheme: on,
        christmasTheme: on ? false : appSettings.christmasTheme,
        autumnTheme: on ? false : appSettings.autumnTheme,
        sakuraTheme: on ? false : appSettings.sakuraTheme,
        firefliesTheme: on ? false : appSettings.firefliesTheme,
      });
      return appSettings;
    }
  );

  ipcMain.handle(
    "settings:set-rain",
    async (
      _e,
      patch: {
        amount?: unknown;
        speed?: unknown;
      }
    ) => {
      await saveSettings({
        ...appSettings,
        rainAmount:
          patch?.amount === undefined
            ? appSettings.rainAmount
            : clampUnit(patch.amount, appSettings.rainAmount),
        rainSpeed:
          patch?.speed === undefined
            ? appSettings.rainSpeed
            : clampUnit(patch.speed, appSettings.rainSpeed),
      });
      return appSettings;
    }
  );

  
  ipcMain.handle(
    "settings:set-fireflies-theme",
    async (_e, enabled: unknown) => {
      const on = enabled === true;
      await saveSettings({
        ...appSettings,
        firefliesTheme: on,
        christmasTheme: on ? false : appSettings.christmasTheme,
        autumnTheme: on ? false : appSettings.autumnTheme,
        sakuraTheme: on ? false : appSettings.sakuraTheme,
        rainTheme: on ? false : appSettings.rainTheme,
      });
      return appSettings;
    }
  );

  ipcMain.handle(
    "settings:set-fireflies",
    async (
      _e,
      patch: {
        amount?: unknown;
        speed?: unknown;
      }
    ) => {
      await saveSettings({
        ...appSettings,
        firefliesAmount:
          patch?.amount === undefined
            ? appSettings.firefliesAmount
            : clampUnit(patch.amount, appSettings.firefliesAmount),
        firefliesSpeed:
          patch?.speed === undefined
            ? appSettings.firefliesSpeed
            : clampUnit(patch.speed, appSettings.firefliesSpeed),
      });
      return appSettings;
    }
  );

  ipcMain.handle("settings:list-local-shells", async () => {
    if (process.platform === "win32") {
      return {
        platform: "win32" as const,
        current: appSettings.localShell,
        shells: detectWindowsShells(),
      };
    }
    return {
      platform: process.platform,
      current: appSettings.localShell,
      shells: [] as Array<{
        id: "powershell" | "cmd" | "gitbash";
        available: boolean;
        path: string | null;
      }>,
    };
  });

  ipcMain.handle("shell:open-external", async (_e, url: string) => {
    if (!/^https?:\/\//i.test(url)) return { ok: false as const };
    await shell.openExternal(url);
    return { ok: true as const };
  });

  ipcMain.handle("shell:open-path", async (_e, targetPath?: string) => {
    if (typeof targetPath !== "string" || !targetPath.trim()) {
      return { ok: false as const, error: "empty" };
    }
    const err = await shell.openPath(targetPath.trim());
    if (err) return { ok: false as const, error: err };
    return { ok: true as const };
  });

  ipcMain.handle(
    "shell:open-in-editor",
    async (_e, editorId?: string, targetPath?: string) =>
      openPathInEditor(editorId, targetPath)
  );
  ipcMain.handle("shell:list-editors", async () => listExternalEditors());

  ipcMain.handle("fs:home", async () => os.homedir());

  ipcMain.handle(
    "fs:pick-directory",
    async (_e, opts?: { title?: string; defaultPath?: string }) => {
      const dialogOpts = {
        title:
          typeof opts?.title === "string" && opts.title.trim()
            ? opts.title.trim()
            : "Choose folder",
        defaultPath:
          typeof opts?.defaultPath === "string" && opts.defaultPath.trim()
            ? opts.defaultPath.trim()
            : os.homedir(),
        properties: ["openDirectory", "createDirectory"] as Array<
          "openDirectory" | "createDirectory"
        >,
      };
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);
      if (result.canceled || !result.filePaths[0]) return null;
      return result.filePaths[0];
    }
  );

  ipcMain.handle("ssh:list-identities", async () => listSshIdentities());

  ipcMain.handle("ssh:default-identity", async () => defaultSshIdentity());

  ipcMain.handle("ssh:pick-identity", async () =>
    pickSshIdentity(mainWindow)
  );

  ipcMain.handle("ssh:read-public-key", async (_e, identityPath?: string) => {
    if (typeof identityPath !== "string") {
      return { ok: false as const, reason: "empty" };
    }
    return readSshPublicKey(identityPath);
  });

  ipcMain.handle("ssh:copy-public-key", async (_e, identityPath?: string) => {
    if (typeof identityPath !== "string") {
      return { ok: false as const, reason: "empty" };
    }
    const pub = await readSshPublicKey(identityPath);
    if (!pub.ok) return pub;
    try {
      clipboard.writeText(pub.content);
      return { ok: true as const, path: pub.path };
    } catch {
      return { ok: false as const, reason: "clipboard_failed" };
    }
  });

  ipcMain.handle("clipboard:read-text", async () => {
    try {
      return clipboard.readText();
    } catch {
      return "";
    }
  });

  ipcMain.handle("clipboard:write-text", async (_e, text?: string) => {
    if (typeof text !== "string" || !text) {
      return { ok: false as const };
    }
    try {
      clipboard.writeText(text);
      return { ok: true as const };
    } catch {
      return { ok: false as const };
    }
  });

  ipcMain.handle("ssh:generate-identity", async (_e, nameHint?: string) =>
    generateSshIdentity(typeof nameHint === "string" ? nameHint : undefined)
  );

  ipcMain.handle(
    "ssh:password-status",
    async (_e, sessionId?: string) => {
      if (typeof sessionId !== "string" || !sessionId.trim()) {
        return { hasPassword: false };
      }
      return { hasPassword: await hasSshPassword(sessionId) };
    }
  );

  ipcMain.handle(
    "ssh:set-password",
    async (_e, input?: { sessionId?: string; password?: string }) => {
      const sessionId =
        typeof input?.sessionId === "string" ? input.sessionId.trim() : "";
      if (!sessionId) return { ok: false as const, reason: "missing_session" };
      const password =
        typeof input?.password === "string" ? input.password : "";
      await saveSshPassword(sessionId, password);
      return { ok: true as const };
    }
  );

  ipcMain.handle("ssh:clear-password", async (_e, sessionId?: string) => {
    if (typeof sessionId === "string") await clearSshPassword(sessionId);
    return { ok: true as const };
  });

  ipcMain.handle(
    "ssh:install-public-key",
    async (
      _e,
      input?: {
        sessionId?: string;
        identityPath?: string;
        password?: string;
        session?: Partial<SavedSession>;
      }
    ) => {
      const identityPath =
        typeof input?.identityPath === "string" ? input.identityPath.trim() : "";
      if (!identityPath) {
        return { ok: false as const, reason: "empty" };
      }

      let password =
        typeof input?.password === "string" ? input.password.trim() : "";
      const sessionId =
        typeof input?.sessionId === "string" ? input.sessionId.trim() : "";

      let session = sessionId ? sessionStore.get(sessionId) : undefined;
      if (!session && input?.session?.host && input.session.user) {
        session = {
          id: sessionId || "draft",
          name: input.session.name || input.session.host,
          host: input.session.host,
          user: input.session.user,
          port: input.session.port,
          proxyJump: input.session.proxyJump,
          identityFile: undefined,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      }
      if (!session) {
        return { ok: false as const, reason: "missing_session" };
      }
      if (!password && sessionId) {
        password = await loadSshPassword(sessionId);
      }
      if (!password) {
        return { ok: false as const, reason: "empty_password" };
      }
      return installSshPublicKey({ session, identityPath, password });
    }
  );

  ipcMain.handle("metrics:local", async () => collectLocalMetrics());

  ipcMain.handle("metrics:tab", async (_e, tabId?: string) => {
    const id = typeof tabId === "string" ? tabId.trim() : "";
    if (!id) return collectLocalMetrics();
    const tab = tabs.get(id);
    if (!tab?.backend) return collectLocalMetrics();
    if (tab.backend.target.kind === "ssh" && "session" in tab.backend) {
      // Windows has no ControlMaster, so each fetch is a fresh ssh.exe
      // handshake. Reuse the last result there instead of reconnecting every poll.
      if (process.platform === "win32") {
        const hit = remoteMetricsCache.get(id);
        if (hit && Date.now() - hit.at < WIN_REMOTE_METRICS_TTL_MS) return hit.metrics;
        const metrics = await collectRemoteMetrics(tab.backend as SshPtyBackend);
        remoteMetricsCache.set(id, { at: Date.now(), metrics });
        return metrics;
      }
      return collectRemoteMetrics(tab.backend as SshPtyBackend);
    }
    return collectLocalMetrics();
  });

  ipcMain.handle("fs:indent-config", (_e, filePath?: string) =>
    typeof filePath === "string" && path.isAbsolute(filePath) ? resolveIndentConfig(filePath) : {}
  );

  // Only the newest search keeps running; an older one stops as soon as it notices.
  let latestSearch = 0;
  ipcMain.handle("fs:search", async (_e, input?: { id?: number; root?: string; query?: string; mode?: string; caseSensitive?: boolean; regex?: boolean; wholeWord?: boolean }) => {
    const id = typeof input?.id === "number" ? input.id : 0;
    latestSearch = Math.max(latestSearch, id);
    return searchFiles(
      {
        root: typeof input?.root === "string" ? input.root : "",
        query: typeof input?.query === "string" ? input.query : "",
        mode: input?.mode === "name" ? "name" : "content",
        caseSensitive: input?.caseSensitive === true,
        regex: input?.regex === true,
        wholeWord: input?.wholeWord === true,
      },
      () => id < latestSearch
    );
  });

  ipcMain.handle("fs:list", async (_e, dirPath?: string) => {
    return listLocalDir(dirPath);
  });

  ipcMain.handle(
    "fs:list-tab",
    async (_e, input: { tabId: string; dirPath?: string }) => {
      const tab = tabs.get(input.tabId);
      if (!tab?.backend) {
        return { error: "No tab", path: "", entries: [] as const };
      }
      if (tab.backend.target.kind === "local") {
        return listLocalDir(input.dirPath);
      }
      return listRemoteDir(tab.backend, input.dirPath);
    }
  );

  ipcMain.handle("fs:read-file", async (_e, filePath?: string, encoding?: string) => {
    return readLocalTextFile(filePath, encoding);
  });

  ipcMain.handle("fs:read-pdf", async (_e, filePath?: string) => {
    return readLocalPdf(filePath);
  });

  ipcMain.handle("fs:read-sheet", async (_e, filePath?: string) => {
    return readLocalSheet(filePath);
  });

  ipcMain.handle("fs:write-sheet", async (e, req: SheetSaveRequest) => {
    if (e.sender !== mainWindow?.webContents) return { error: "unavailable" };
    return saveSheet({ ...req, path: path.resolve(String(req.path)) });
  });

  // 3D card: model bytes, versions, export (electron/model3d-*.ts).
  const model3dCall = async <T>(fn: () => Promise<T>): Promise<T | { error: string }> => {
    try {
      return await fn();
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
  ipcMain.handle("model3d:read", (_e, modelId: string) =>
    model3dCall(async () => {
      const manifest = await model3dEngine.manifest(String(modelId));
      const glb = await model3dEngine.read(manifest.id);
      return { manifest, data: glb };
    })
  );
  ipcMain.handle("model3d:revert", (_e, modelId: string, n: number) =>
    model3dCall(() => model3dEngine.revert(String(modelId), Number(n)))
  );
  ipcMain.handle("model3d:export", (_e, modelId: string, target: string) =>
    model3dCall(async () => {
      const manifest = await model3dEngine.manifest(String(modelId));
      const t = target === "game" || target === "raw" ? target : "web";
      const safe = manifest.title.replace(/[\\/:*?"<>|\r\n]+/g, " ").trim() || "model";
      const opts = {
        defaultPath: path.join(app.getPath("downloads"), `${safe}${t === "web" ? "-web" : ""}.glb`),
        filters: [{ name: "GLB", extensions: ["glb"] }],
      };
      const pick = mainWindow ? await dialog.showSaveDialog(mainWindow, opts) : await dialog.showSaveDialog(opts);
      if (pick.canceled || !pick.filePath) return { canceled: true };
      return model3dEngine.exportTo(manifest.id, pick.filePath, t);
    })
  );

  // A box picked on a PDF page, saved as a PNG so Claude's prompt can take it as an image.
  ipcMain.handle("pdf:save-area", async (_e, png?: string) => {
    const m = typeof png === "string" ? /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(png) : null;
    if (!m) return { error: "bad input" };
    const bytes = Buffer.from(m[1], "base64");
    if (!bytes.length || bytes.length > 25 * 1024 * 1024) return { error: "bad size" };
    const dir = path.join(dataDir(), "pdf-areas");
    try {
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, `area-${Date.now()}.png`);
      await writeFile(file, bytes);
      // Old crops are not needed once the conversation moved on.
      const cutoff = Date.now() - 7 * 86_400_000;
      for (const name of await readdir(dir)) {
        const p = path.join(dir, name);
        if ((await stat(p)).mtimeMs < cutoff) await rm(p, { force: true });
      }
      return { path: file };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  const pdfOcr = createPdfOcr(path.join(dataDir(), "pdf-ocr"));
  ipcMain.handle(
    "pdf:ocr",
    async (_e, input: { path?: string; page?: number; png?: string }) => {
      if (!input?.path || !input.png || !input.page) return { error: "bad input" };
      return pdfOcr.recognize({ path: input.path, page: input.page, png: input.png });
    }
  );

  ipcMain.handle(
    "fs:write-file",
    async (_e, input: { path?: string; content?: string } & EditorWriteOptions) => {
      return writeLocalTextFile(input?.path, input?.content ?? "", input);
    }
  );

  ipcMain.handle(
    "fs:read-tab-file",
    async (_e, input: { tabId: string; path?: string; encoding?: string }) => {
      const tab = tabs.get(input.tabId);
      if (!tab?.backend) return { error: "No tab" };
      if (tab.backend.target.kind === "local") {
        return readLocalTextFile(input.path, input.encoding);
      }
      return readRemoteTextFile(tab.backend, input.path, input.encoding);
    }
  );

  ipcMain.handle(
    "fs:write-tab-file",
    async (_e, input: { tabId: string; path?: string; content?: string } & EditorWriteOptions) => {
      const tab = tabs.get(input.tabId);
      if (!tab?.backend) return { error: "No tab" };
      if (tab.backend.target.kind === "local") {
        return writeLocalTextFile(input.path, input.content ?? "", input);
      }
      return writeRemoteTextFile(tab.backend, input.path, input.content ?? "", input);
    }
  );

  /** Copy Finder/OS paths into a local directory (recursive) with progress. */
  ipcMain.handle(
    "fs:copy-into",
    async (
      _e,
      input: { destDir: string; sources: string[]; transferId?: string; overwrite?: boolean }
    ) => {
      const destDir = (input.destDir || "").trim();
      const sources = (input.sources || [])
        .map((s) => s.trim())
        .filter(Boolean);
      const transferId = (input.transferId || "").trim() || newId();
      if (!destDir) return { error: "No destination" };
      if (!sources.length) return { error: "No files" };
      if (!input.overwrite) {
        const conflicts = await localCopyConflicts(sources, destDir);
        if (conflicts.length) return { conflicts };
      }
      return copyLocalWithProgress(sources, destDir, transferId);
    }
  );

  /** Upload local paths into the SSH tab's directory via ControlMaster. */
  ipcMain.handle(
    "fs:upload-tab",
    async (
      _e,
      input: {
        tabId: string;
        destDir: string;
        sources: string[];
        transferId?: string;
        overwrite?: boolean;
      }
    ) => {
      const tab = tabs.get(input.tabId);
      const backend = tab?.backend;
      if (!backend || backend.target.kind !== "ssh" || !("session" in backend)) {
        return { error: "No SSH tab" };
      }
      const destDir = (input.destDir || "").trim() || "~";
      const sources = (input.sources || [])
        .map((s) => s.trim())
        .filter(Boolean);
      const transferId = (input.transferId || "").trim() || newId();
      if (!sources.length) return { error: "No files" };
      {
        const ssh = backend as SshPtyBackend;
        if (!input.overwrite) {
          const names = sources.map((s) => path.basename(s));
          const probe = await ssh.exec(remoteExistingCommand(destDir, names), {
            timeoutMs: 30_000,
            shell: "plain",
          });
          if (probe.timedOut || (probe.exitCode != null && probe.exitCode !== 0)) {
            return { error: (probe.stderr || "").trim() || "Could not check the destination" };
          }
          const conflicts = names.filter(
            (name, i) => names.indexOf(name) < i || probe.stdout.split(/\s+/).includes(String(i))
          );
          if (conflicts.length) return { conflicts: [...new Set(conflicts)] };
        }
        return uploadFilesViaScp(ssh.session, sources, destDir, {
          password: ssh.authPassword,
          onProgress: (p) =>
            emitTransferProgress({
              transferId,
              percent: p.percent,
              transferred: p.transferred,
              total: p.total,
              currentName: p.currentName,
            }),
        });
      }
    }
  );

  /** Download remote paths from the SSH tab into a local directory. */
  ipcMain.handle(
    "fs:download-tab",
    async (
      _e,
      input: {
        tabId: string;
        destDir: string;
        sources: string[];
        transferId?: string;
        overwrite?: boolean;
      }
    ) => {
      const tab = tabs.get(input.tabId);
      const backend = tab?.backend;
      if (!backend || backend.target.kind !== "ssh" || !("session" in backend)) {
        return { error: "No SSH tab" };
      }
      const destDir = (input.destDir || "").trim();
      const sources = (input.sources || [])
        .map((s) => s.trim())
        .filter(Boolean);
      const transferId = (input.transferId || "").trim() || newId();
      if (!destDir) return { error: "No destination" };
      if (!sources.length) return { error: "No files" };
      if (!input.overwrite) {
        const conflicts = await downloadConflicts(sources, destDir);
        if (conflicts.length) return { conflicts };
      }
      try {
        await mkdir(destDir, { recursive: true });
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
        };
      }
      {
        const ssh = backend as SshPtyBackend;
        return downloadFilesViaScp(ssh.session, sources, destDir, {
          password: ssh.authPassword,
          onProgress: (p) =>
            emitTransferProgress({
              transferId,
              percent: p.percent,
              transferred: p.transferred,
              total: p.total,
              currentName: p.currentName,
            }),
        });
      }
    }
  );

  ipcMain.handle(
    "fs:rename",
    async (_e, input: { fromPath: string; toPath: string }) => {
      const fromPath = (input.fromPath || "").trim();
      const toPath = (input.toPath || "").trim();
      if (!fromPath || !toPath) return { error: "Missing path" };
      if (fromPath.includes("\0") || toPath.includes("\0")) {
        return { error: "Invalid path" };
      }
      try {
        await renameNoClobber(fromPath, toPath);
        return { ok: true as const };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  ipcMain.handle(
    "fs:delete",
    async (_e, input: { targetPath: string }) => {
      const targetPath = (input.targetPath || "").trim();
      if (!targetPath) return { error: "Missing path" };
      if (targetPath.includes("\0")) return { error: "Invalid path" };
      try {
        await rm(targetPath, { recursive: true, force: false });
        return { ok: true as const };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  ipcMain.handle(
    "fs:rename-tab",
    async (
      _e,
      input: { tabId: string; fromPath: string; toPath: string }
    ) => {
      const tab = tabs.get(input.tabId);
      if (!tab?.backend) return { error: "No tab" };
      const fromPath = (input.fromPath || "").trim();
      const toPath = (input.toPath || "").trim();
      if (!fromPath || !toPath) return { error: "Missing path" };
      if (fromPath.includes("\0") || toPath.includes("\0")) {
        return { error: "Invalid path" };
      }
      if (tab.backend.target.kind === "local") {
        try {
          await renameNoClobber(fromPath, toPath);
          return { ok: true as const };
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }
      const result = await tab.backend.exec(
        remoteRenameCommand(fromPath, toPath),
        { cwd: "~", timeoutMs: 30_000, shell: "plain" }
      );
      if (result.timedOut) return { error: "Rename timed out" };
      if (result.exitCode === RENAME_TARGET_EXISTS) {
        return { error: `Already exists: ${path.posix.basename(toPath)}` };
      }
      if (result.exitCode !== 0) {
        return {
          error: (result.stderr || result.stdout || "Rename failed")
            .trim()
            .slice(0, 400),
        };
      }
      return { ok: true as const };
    }
  );

  ipcMain.handle(
    "fs:delete-tab",
    async (_e, input: { tabId: string; targetPath: string }) => {
      const tab = tabs.get(input.tabId);
      if (!tab?.backend) return { error: "No tab" };
      const targetPath = (input.targetPath || "").trim();
      if (!targetPath) return { error: "Missing path" };
      if (targetPath.includes("\0")) return { error: "Invalid path" };
      if (targetPath === "/" || targetPath === "~" || targetPath === ".") {
        return { error: "Refusing to delete that path" };
      }
      if (tab.backend.target.kind === "local") {
        try {
          await rm(targetPath, { recursive: true, force: false });
          return { ok: true as const };
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }
      const q = (p: string) => `'${p.replace(/'/g, `'\"'\"'`)}'`;
      const result = await tab.backend.exec(`rm -rf -- ${q(targetPath)}`, {
        cwd: "~",
        timeoutMs: 60_000,
        shell: "plain",
      });
      if (result.timedOut) return { error: "Delete timed out" };
      if (result.exitCode !== 0) {
        return {
          error: (result.stderr || result.stdout || "Delete failed")
            .trim()
            .slice(0, 400),
        };
      }
      return { ok: true as const };
    }
  );

  /** `tabId`: the SSH tab the path is on; without one it is on this computer. */
  const fileOp = async (
    tabId: string | undefined,
    local: () => Promise<string>,
    command: string
  ): Promise<{ path: string } | { error: string }> => {
    try {
      const backend = tabId ? tabs.get(tabId)?.backend : undefined;
      if (tabId && !backend) return { error: "No tab" };
      if (!backend || backend.target.kind === "local") return { path: await local() };
      const result = await backend.exec(command, { cwd: "~", timeoutMs: 60_000, shell: "plain" });
      if (result.timedOut) return { error: "Timed out" };
      if (result.exitCode === TARGET_EXISTS) return { error: "Already exists" };
      if (result.exitCode !== 0) return { error: (result.stderr || result.stdout || "Failed").trim().slice(0, 400) };
      return { path: result.stdout.trim() };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
  const badPath = (p: unknown): boolean => typeof p !== "string" || !p.trim() || p.includes("\0");

  ipcMain.handle("fs:create", async (_e, input: { tabId?: string; path: string; kind: "file" | "dir" }) => {
    if (badPath(input.path)) return { error: "Invalid path" };
    const kind = input.kind === "dir" ? "dir" : "file";
    return fileOp(
      input.tabId,
      async () => (await createLocal(input.path, kind), input.path),
      remoteCreateCommand(input.path, kind)
    );
  });

  ipcMain.handle("fs:paste", async (_e, input: { tabId?: string; from: string; toDir: string; move: boolean }) => {
    if (badPath(input.from) || badPath(input.toDir)) return { error: "Invalid path" };
    const move = input.move === true;
    return fileOp(
      input.tabId,
      () => pasteLocal(input.from, input.toDir, move),
      remotePasteCommand(input.from, input.toDir, move)
    );
  });

  ipcMain.handle("fs:reveal", async (_e, target: string) => {
    if (!badPath(target)) shell.showItemInFolder(path.resolve(target));
  });

  ipcMain.handle("meeting:list", async () => listMeetings());

  registerMeetingRecorderIpc({
    language: () => (appSettings.locale === "en" ? "en" : "ko"),
  });

  ipcMain.handle("meeting:create", async (_e, title?: string) =>
    createMeeting(title)
  );

  ipcMain.handle("meeting:get", async (_e, id: string) => getMeeting(id));

  ipcMain.handle(
    "meeting:save",
    async (
      _e,
      input: {
        id: string;
        title?: string;
        durationMs?: number;
        status?: MeetingStatus;
        transcript?: string;
        notes?: string;
        summary?: string;
      }
    ) => {
      const { id, ...patch } = input;
      return saveMeeting(id, patch);
    }
  );

  ipcMain.handle(
    "meeting:save-audio",
    async (_e, input: { id: string; data: Uint8Array | ArrayBuffer }) => {
      const bytes =
        input.data instanceof Uint8Array
          ? input.data
          : new Uint8Array(input.data);
      return saveMeetingAudio(input.id, bytes);
    }
  );

  ipcMain.handle("meeting:delete", async (_e, id: string) =>
    deleteMeeting(id)
  );

  ipcMain.handle("meeting:export", async (_e, id: string) =>
    exportMeeting(id, mainWindow)
  );

  ipcMain.handle("meeting:summarize", async (_e, id: string) => {
    const meeting = await getMeeting(id);
    if (!meeting) return { error: "not_found" };
    const transcript = meeting.transcript.trim();
    const notes = meeting.notes.trim();
    if (!transcript && !notes) {
      return { error: "no_content" };
    }
    const locale = appSettings.locale;
    const prompt =
      locale === "ko"
        ? [
            "아래 회의 받아쓰기와 메모를 한국어로 요약하세요.",
            "마크다운만 출력하세요. 도구를 쓰지 마세요.",
            "",
            "## 받아쓰기",
            transcript || "(없음)",
            "",
            "## 메모",
            notes || "(없음)",
            "",
            "포함할 내용:",
            "- 한 줄 개요",
            "- 핵심 결정",
            "- 액션 아이템 (담당/기한 있으면 포함)",
            "- 미결 질문",
          ].join("\n")
        : [
            "Summarize the meeting transcript and notes below.",
            "Reply with markdown only. Do not use tools.",
            "",
            "## Transcript",
            transcript || "(none)",
            "",
            "## Notes",
            notes || "(none)",
            "",
            "Include:",
            "- One-line overview",
            "- Key decisions",
            "- Action items (owner/due if present)",
            "- Open questions",
          ].join("\n");

    const printed = await runClaudePrint({ prompt });
    if (!printed.ok) {
      return { error: printed.error };
    }
    const summary = printed.text.trim();
    if (!summary) return { error: "empty" };
    const saved = await saveMeeting(id, { summary, status: "done" });
    return { ok: true as const, summary, meeting: saved };
  });

  registerJournalIpc({
    getSettings: () => appSettings,
    saveSettings,
    runJournalBackupNow,
  });
}

app.setName("Drift");
if (process.platform === "win32") {
  // Needed for correct taskbar grouping / notifications on Windows.
  app.setAppUserModelId("app.drift.desktop");
}

function configureWinOpenSsh(): void {
  if (process.platform !== "win32") return;
  const dir = app.isPackaged
    ? path.join(process.resourcesPath, "win-openssh")
    : path.join(__dirname, "../resources/win-openssh");
  setWinOpenSshDir(dir);
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: "drift-journal",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      bypassCSP: true,
      stream: true,
    },
  },
  { scheme: "drift-media", privileges: { standard: true, secure: true, stream: true } },
]);

app.whenReady().then(async () => {
  void warmLoginPath();
  const icon = loadAppIcon();
  const iconPath = existsSync(brandAsset("icon.png"))
    ? brandAsset("icon.png")
    : undefined;
  app.setAboutPanelOptions({
    applicationName: "Drift",
    applicationVersion: app.getVersion(),
    copyright: "Drift",
    ...(iconPath ? { iconPath } : {}),
  });
  if (process.platform === "darwin" && icon) {
    app.dock?.setIcon(icon);
  }

  protocol.handle("drift-journal", (request) => {
    try {
      const url = new URL(request.url);
      const noteId = decodeURIComponent(url.hostname || "");
      const rel = decodeURIComponent(url.pathname || "").replace(/^\/+/, "");
      const abs = resolveJournalMediaPath(noteId, rel);
      if (!abs || !existsSync(abs)) {
        return new Response("Not found", { status: 404 });
      }
      return net.fetch(`file://${abs}`);
    } catch {
      return new Response("Bad request", { status: 400 });
    }
  });

  protocol.handle("drift-media", serveMedia);

  configureWinOpenSsh();
  sessionStore = new SessionStore(dataDir());
  await sessionStore.load();
  appSettings = await loadSettings();
  flowsStore = createFlowsStore(dataDir);
  flowRunner = createFlowRunner({
    getFlow: (id) => flowsStore.get(id),
    findBackend: (pred) => {
      for (const tab of tabs.values()) {
        if (tab.backend && pred(tab.backend)) return tab.backend;
      }
      return null;
    },
    getSession: (id) => sessionStore.get(id),
    loadSshPassword,
    localPtyOpts,
    emit: (event) => {
      flowMcp?.observe(event);
      nextSteps.onFlowEvent(event);
      sendToWindow("flows:event", event);
    },
  });
  flowMcp = createFlowMcp({ store: flowsStore, runner: flowRunner, openCard: openFlowCardOnBoard, listSessions: () => sessionStore.list(), onChange: () => remote?.changed(), confirmRun: async (flow, cardId, signal) => {
    const sessions = await sessionStore.list();
    const sessionName = (id: string) => sessions.find((s) => s.id === id)?.name ?? (id || "?");
    const ko = appSettings.locale === "ko";
    // A phone can scroll, so it gets every command whole.
    const detail = describeFlowSteps(flow, sessionName, { steps: Infinity, command: Infinity });
    return askBoth(
      flowApprovals,
      { cardId, title: ko ? `Flow "${flow.name}"` : `the Flow "${flow.name}"`, detail, signal, turnBound: true },
      (mac) => confirmFlowRun(mainWindow, flow, sessionName, ko, AbortSignal.any(signal ? [mac, signal] : [mac]))
    );
  }, askStep: ({ cardId, flow, label, rest }) => {
    const sessionName = (id: string) => sessionStore.get(id)?.name ?? (id || "?");
    const ko = appSettings.locale === "ko";
    const next = describeFlowSteps(rest, sessionName, { steps: Infinity, command: Infinity });
    return flowApprovals.ask({
      cardId,
      title: ko ? `Flow "${flow.name}"의 승인 단계 "${label}" 다음` : `what follows "${label}" in the Flow "${flow.name}"`,
      detail: next || label,
    });
  } });
  registerIpc();
  inboxService = createInboxService({
    dataDir: dataDir(),
    appVersion: app.getVersion(),
    send: (channel, payload) => sendToWindow(channel, payload),
    listClaudeSessions: () => [...claudeSessions.values()],
    writeToTab: (tabId, data) => {
      const tab = tabs.get(tabId);
      if (!tab?.backend) return false;
      tab.backend.write(data);
      return true;
    },
  });
  registerInboxIpc(ipcMain, inboxService);
  registerHandoffIpc(ipcMain, {
    dataDir,
    listClaudeSessions: () => [...claudeSessions.values()],
    writeToTab: (tabId, data) => {
      const tab = tabs.get(tabId);
      if (!tab?.backend) return false;
      tab.backend.write(data);
      return true;
    },
  });
  registerSubagentIpc(ipcMain, {
    listClaudeSessions: () => [...claudeSessions.values()],
  });
  registerAutomations();
  remote = createRemote();
  void remote.init().catch((err) => console.warn("[remote] failed to start", err));
  try {
    await ensureClaudeHost().startServer();
  } catch (err) {
    console.warn("[claude-host] hook server failed to start", err);
  }
  buildApplicationMenu();
  createWindow();
  watchClaudeProcesses();
  initAutoUpdater(() => mainWindow, unsavedGuard);
  void maybeRunScheduledJournalBackup();
  void watchJournal(() => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("journal:changed");
    }
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// Ask before unsaved editor changes are dropped. Registered first: the quit
// steps below must not run when the user cancels.
app.on("before-quit", (e) => {
  if (!unsavedGuard.allow()) e.preventDefault();
});

// A live meeting recording is written to audio.wav before the app exits.
let meetingQuitSave: "idle" | "saving" | "done" = "idle";
app.on("before-quit", (e) => {
  if (unsavedGuard.blocked()) return;
  if (meetingQuitSave === "done") return;
  // Another quit hook (journal backup) may re-trigger quit mid-save — hold it.
  if (meetingQuitSave === "saving") {
    e.preventDefault();
    return;
  }
  if (!isRecordingActive()) return;
  e.preventDefault();
  meetingQuitSave = "saving";
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 8_000));
  void Promise.race([saveRecordingForQuit(), timeout]).finally(() => {
    meetingQuitSave = "done";
    app.quit();
  });
});

let journalBackupQuitStarted = false;
app.on("before-quit", (e) => {
  if (unsavedGuard.blocked()) return;
  if (journalBackupQuitStarted) return;
  if (!appSettings.journalBackupEnabled) return;
  if (!appSettings.journalBackupPath?.trim()) return;
  // Always snapshot on quit when enabled so the latest memos are covered.
  e.preventDefault();
  journalBackupQuitStarted = true;
  const timeout = new Promise<void>((resolve) => {
    setTimeout(resolve, 12_000);
  });
  void Promise.race([
    runJournalBackupNow({ force: true }).then(() => undefined),
    timeout,
  ])
    .catch((err) => {
      console.warn("[journal-backup] quit backup failed:", err);
    })
    .finally(() => {
      app.quit();
    });
});

app.on("will-quit", () => {
  killClaudePrintChildren();
  remote?.dispose();
});

app.on("window-all-closed", () => {
  disposeAllTabs();
  claudeSessions.clear();
  claudeTabToCard.clear();
  claudeHost?.stop();
  claudeHost = null;
  if (process.platform !== "darwin") app.quit();
});

process.on("uncaughtException", (err) => {
  // The box blocks the whole app until it is closed: say why first.
  console.error("[main] uncaught exception", err);
  dialog.showErrorBox("Drift error", err.message);
});
