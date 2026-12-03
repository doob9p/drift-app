import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  safeStorage,
  dialog,
  session,
  shell,
  type MenuItemConstructorOptions,
  type NativeImage,
} from "electron";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import os from "node:os";
import {
  ApprovalPolicy,
  SessionStore,
  newId,
  parseSshConfig,
  type ApprovalDecision,
  type ProposedAction,
  type SavedSession,
} from "@drift/core";
import {
  createLocalPty,
  detectWindowsShells,
  type LocalPtyBackend,
} from "@drift/host-local";
import {
  createSshPty,
  downloadFilesViaScp,
  setWinOpenSshDir,
  uploadFilesViaScp,
  type SshPtyBackend,
} from "@drift/host-ssh";
import { listModels, sendAgent } from "@drift/agent-cursor";
import type {
  AppLocale,
  AppSettings,
  BoardSizeId,
  ChatMode,
  LocalShellId,
  TokenUsageSnapshot,
  UsageCostSnapshot,
} from "@drift/core";
import { fetchCursorAccountUsage } from "./cursor-usage";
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
  createJournalFolder,
  createJournalNote,
  deleteJournalFolder,
  deleteJournalNote,
  getJournalNote,
  listJournalFolders,
  listJournalMemosInRange,
  listJournalNotes,
  listJournalNotesByIds,
  localDateKey,
  localWeekRange,
  renameJournalFolder,
  resolveJournalMediaPath,
  saveJournalAsset,
  saveJournalNote,
  upsertJournalSummary,
} from "./journal";
import {
  createJournalBackup,
  detectJournalBackupCandidates,
  listJournalBackups,
  restoreJournalBackup,
  deleteJournalBackup,
  shouldRunScheduledJournalBackup,
} from "./journal-backup";
import { runClaudePrint } from "./claude-print";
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
import { createWebAi } from "./web-ai";
import { randomUUID as webAiRequestId } from "node:crypto";
import { createFlowRunner } from "./flow-runner";
import type { FlowStep } from "@drift/core";
import {
  createClaudeHost,
  type ClaudeAgentStatus,
  type ClaudeHost,
  type ClaudeSessionRecord,
} from "./claude-host";
import { checkMcpHealth, listMcpConfig } from "./claude-mcp";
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
  deleteClaudeTranscript,
  forgetClaudeProject,
  listClaudeProjectFolders,
  listClaudeTranscripts,
  listLocalBranches,
  previewWorktreePath,
  removeWorktree,
  resolveGitRoot,
} from "./claude-projects";
import { createPotomonService, registerPotomonIpc } from "./potomon/service";
import { createInboxService, registerInboxIpc, type InboxService } from "./inbox/service";

type Backend = LocalPtyBackend | SshPtyBackend;

type Tab = {
  id: string;
  title: string;
  backend: Backend | null;
  ready: boolean;
  buffer: string[];
  /** Rolling raw PTY output for agent context (ANSI stripped on read). */
  scrollback: string;
  lastCwd?: string;
  lastCols?: number;
  lastRows?: number;
  oscBuf?: string;
  unsub?: () => void;
  unsubExit?: () => void;
};

const SCROLLBACK_MAX_CHARS = 48_000;
const AGENT_TAIL_MAX_CHARS = 8_000;

function stripAnsi(s: string): string {
  return s
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[PX^_][\s\S]*?\x1b\\/g, "")
    .replace(/\x1b./g, "");
}

function appendScrollback(tab: Tab, data: string): void {
  tab.scrollback += data;
  if (tab.scrollback.length > SCROLLBACK_MAX_CHARS) {
    tab.scrollback = tab.scrollback.slice(-SCROLLBACK_MAX_CHARS);
  }
}

function terminalTailForAgent(tab: Tab): string {
  const plain = stripAnsi(tab.scrollback).replace(/\r/g, "");
  if (plain.length <= AGENT_TAIL_MAX_CHARS) return plain.trimEnd();
  return plain
    .slice(-AGENT_TAIL_MAX_CHARS)
    .replace(/^[^\n]*\n/, "")
    .trimEnd();
}

let cwdPollTimer: NodeJS.Timeout | null = null;

type SessionUsage = {
  turns: number;
  usage: TokenUsageSnapshot;
  cost: UsageCostSnapshot;
};

let mainWindow: BrowserWindow | null = null;
let sessionStore: SessionStore;
let flowsStore: ReturnType<typeof createFlowsStore>;
let flowRunner: ReturnType<typeof createFlowRunner>;
const tabs = new Map<string, Tab>();
/** Open Claude board cards (for MCP list_sessions / send_to_session). */
const claudeSessions = new Map<string, ClaudeSessionRecord>();
/** tabId → cardId for Claude PTYs. */
const claudeTabToCard = new Map<string, string>();
let claudeHost: ClaudeHost | null = null;
let inboxService: InboxService | null = null;
const policy = new ApprovalPolicy("ask");

/** Pending renderer replies for Claude web control (`web:ai-request`). */
const webAiPending = new Map<string, (value: unknown) => void>();
ipcMain.on("app:request-attention", () => {
  const win = mainWindow;
  if (!win || win.isDestroyed() || win.isFocused()) return;
  if (process.platform === "darwin") app.dock?.bounce("informational");
  else win.flashFrame(true);
});
ipcMain.on("web:ai-reply", (_e, msg: { reqId?: string; result?: unknown }) => {
  const resolve = msg?.reqId ? webAiPending.get(msg.reqId) : undefined;
  if (!resolve) return;
  webAiPending.delete(msg.reqId!);
  resolve(msg.result);
});
const webAi = createWebAi({
  ask: (type, payload, timeoutMs = 8000) => {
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
  },
  tell: (type, payload) => {
    mainWindow?.webContents.send("web:ai-request", { reqId: "", type, payload });
  },
});

function ensureClaudeHost(): ClaudeHost {
  if (claudeHost) return claudeHost;
  claudeHost = createClaudeHost({
    hooksDir: () => path.join(dataDir(), "claude-hooks"),
    userDataDir: dataDir,
    localShellKind: () =>
      process.platform === "win32" ? appSettings.localShell : undefined,
    onHook: (payload) => {
      const rec = claudeSessions.get(payload.cardId);
      if (rec) rec.status = payload.status;
      mainWindow?.webContents.send("claude:hook", payload);
    },
    onUsage: (payload) => {
      if (payload.fiveHour || payload.sevenDay) {
        void saveClaudeUsageCache({
          fiveHour: payload.fiveHour,
          sevenDay: payload.sevenDay,
          updatedAt: payload.updatedAt,
        });
      }
      mainWindow?.webContents.send("claude:usage", payload);
    },
    writeToTab: (tabId, data) => {
      const tab = tabs.get(tabId);
      if (!tab?.backend) return false;
      tab.backend.write(data);
      return true;
    },
    listOtherSessions: (fromCardId) =>
      [...claudeSessions.values()].filter((s) => s.cardId !== fromCardId),
    webTool: (fromCardId, tool, args) => webAi.handleTool(fromCardId, tool, args),
    sendToInbox: async (fromCardId, body) => {
      if (!inboxService) return { error: "수신함이 아직 준비되지 않았습니다" };
      const rec = claudeSessions.get(fromCardId);
      return inboxService.sendFromSession(rec?.cwd ?? "", rec?.title ?? "Claude", body);
    },
    askChannel: async (fromCardId, body) => {
      if (!inboxService) return { error: "수신함이 아직 준비되지 않았습니다" };
      const rec = claudeSessions.get(fromCardId);
      return inboxService.askChannel(fromCardId, rec?.title ?? "Claude", body);
    },
  });
  return claudeHost;
}

function unregisterClaudeByTab(tabId: string): void {
  const cardId = claudeTabToCard.get(tabId);
  if (!cardId) return;
  claudeTabToCard.delete(tabId);
  claudeSessions.delete(cardId);
}
const pendingApprovals = new Map<
  string,
  {
    resolve: (d: ApprovalDecision) => void;
    action: ProposedAction;
    tabId: string;
  }
>();
/** In-flight agent turns keyed by Drift runId. */
const activeAgentRuns = new Map<string, AbortController>();
function clampUnit(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

let appSettings: AppSettings = {
  modelId: "composer-2.5",
  chatMode: "agent",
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

function stopAgentRuns(runId?: string): { stopped: string[] } {
  const stopped: string[] = [];
  for (const [id, pending] of [...pendingApprovals.entries()]) {
    if (runId && id !== runId) continue;
    pendingApprovals.delete(id);
    pending.resolve({ type: "deny", feedback: "Stopped by user" });
    if (!stopped.includes(id)) stopped.push(id);
  }
  for (const [id, controller] of [...activeAgentRuns.entries()]) {
    if (runId && id !== runId) continue;
    if (!controller.signal.aborted) controller.abort();
    if (!stopped.includes(id)) stopped.push(id);
  }
  return { stopped };
}

/**
 * Open a local folder in the Cursor desktop app.
 * Prefer the `cursor` CLI with `-n` so an already-running Cursor still opens
 * this folder (plain `open -a Cursor` often only focuses the existing app).
 */
function openPathInCursorApp(
  targetPath?: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const raw = typeof targetPath === "string" ? targetPath.trim() : "";
  if (!raw) return Promise.resolve({ ok: false, error: "empty" });
  const dir = path.resolve(raw);
  if (!existsSync(dir)) return Promise.resolve({ ok: false, error: "not_found" });

  type Candidate = { cmd: string; args: string[]; shell?: boolean };
  const candidates: Candidate[] = [];
  if (process.platform === "darwin") {
    const appBin =
      "/Applications/Cursor.app/Contents/Resources/app/bin/cursor";
    // `-n` = new window with this folder (reliable when Cursor is already open).
    if (existsSync(appBin)) candidates.push({ cmd: appBin, args: ["-n", dir] });
    candidates.push({ cmd: "cursor", args: ["-n", dir] });
    candidates.push({
      cmd: "open",
      args: ["-na", "Cursor", "--args", dir],
    });
  } else if (process.platform === "win32") {
    candidates.push({ cmd: "cursor.cmd", args: ["-n", dir], shell: true });
    candidates.push({ cmd: "cursor", args: ["-n", dir], shell: true });
  } else {
    const appBin = "/usr/share/cursor/bin/cursor";
    if (existsSync(appBin)) candidates.push({ cmd: appBin, args: ["-n", dir] });
    candidates.push({ cmd: "cursor", args: ["-n", dir] });
  }

  const tryOne = (c: Candidate): Promise<void> =>
    new Promise((resolve, reject) => {
      const child = spawn(c.cmd, c.args, {
        stdio: "ignore",
        windowsHide: true,
        shell: c.shell ?? false,
        env: process.env,
      });
      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve();
      };
      child.once("error", (err) => done(err));
      child.once("exit", (code) => {
        // Cursor's launcher exits 0 after handing off; non-zero = real failure.
        if (code === 0 || code === null) done();
        else done(new Error(`exit ${code}`));
      });
    });

  return (async () => {
    let last = "cursor_not_found";
    for (const c of candidates) {
      try {
        await tryOne(c);
        return { ok: true as const };
      } catch (err) {
        last = err instanceof Error ? err.message : String(err);
      }
    }
    return { ok: false as const, error: last };
  })();
}

function applyChatModeToPolicy(mode: ChatMode): void {
  policy.mode = mode === "ask" ? "read-only" : "ask";
  if (mode !== "agent") {
    policy.sessionRules = [];
  }
}
let sessionUsage: SessionUsage = emptySessionUsage();

function emptySessionUsage(): SessionUsage {
  return {
    turns: 0,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 0,
    },
    cost: { rawCostCents: 0, chargedCents: 0 },
  };
}

function dataDir(): string {
  return path.join(app.getPath("userData"), "drift");
}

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

function apiKeyPath(): string {
  return path.join(dataDir(), "api-key.bin");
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
  await writeFile(
    claudeUsageCachePath(),
    JSON.stringify(cleaned, null, 2),
    "utf8"
  );
}

async function loadApiKey(): Promise<string> {
  try {
    const { readFile: rf } = await import("node:fs/promises");
    const buf = await rf(apiKeyPath());
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(buf);
    }
    return buf.toString("utf8");
  } catch {
    return "";
  }
}

async function saveApiKey(key: string): Promise<void> {
  const { mkdir, writeFile } = await import("node:fs/promises");
  await mkdir(dataDir(), { recursive: true });
  if (safeStorage.isEncryptionAvailable()) {
    await writeFile(apiKeyPath(), safeStorage.encryptString(key));
  } else {
    await writeFile(apiKeyPath(), key, "utf8");
  }
}

async function clearApiKey(): Promise<void> {
  const { unlink } = await import("node:fs/promises");
  try {
    await unlink(apiKeyPath());
  } catch {
    /* ignore */
  }
}

function normalizeChatMode(value: unknown): ChatMode {
  return value === "ask" || value === "plan" || value === "agent"
    ? value
    : "agent";
}

function normalizeLocale(value: unknown): AppLocale {
  return value === "en" ? "en" : "ko";
}

async function loadSettings(): Promise<AppSettings> {
  try {
    const raw = await readFile(settingsPath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      modelId: parsed.modelId?.trim() || "composer-2.5",
      chatMode: normalizeChatMode(parsed.chatMode),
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
      modelId: "composer-2.5",
      chatMode: "agent",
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
  const { mkdir, writeFile } = await import("node:fs/promises");
  await mkdir(dataDir(), { recursive: true });
  appSettings = next;
  await writeFile(settingsPath(), JSON.stringify(next, null, 2), "utf8");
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

function addUsage(
  usage: TokenUsageSnapshot,
  cost?: UsageCostSnapshot
): SessionUsage {
  sessionUsage = {
    turns: sessionUsage.turns + 1,
    usage: {
      inputTokens: sessionUsage.usage.inputTokens + usage.inputTokens,
      outputTokens: sessionUsage.usage.outputTokens + usage.outputTokens,
      cacheReadTokens:
        sessionUsage.usage.cacheReadTokens + usage.cacheReadTokens,
      cacheWriteTokens:
        sessionUsage.usage.cacheWriteTokens + usage.cacheWriteTokens,
      totalTokens: sessionUsage.usage.totalTokens + usage.totalTokens,
      reasoningTokens:
        (sessionUsage.usage.reasoningTokens ?? 0) +
        (usage.reasoningTokens ?? 0),
    },
    cost: {
      rawCostCents:
        sessionUsage.cost.rawCostCents + (cost?.rawCostCents ?? 0),
      chargedCents:
        sessionUsage.cost.chargedCents + (cost?.chargedCents ?? 0),
    },
  };
  return sessionUsage;
}

function sendShortcut(
  action: string,
  payload?: Record<string, unknown>
): void {
  mainWindow?.webContents.send("app:shortcut", { action, ...payload });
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
      { role: "toggleDevTools" },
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

function createWindow(): void {
  const icon = loadAppIcon();
  // Match renderer --chrome so the caption overlay blends with the titlebar.
  const chromeBg = "#0b0d11";
  const chromeFg = "#8b95a1";
  // Guard <webview> guests used by board web cards: no preload, no Node, http(s) only.
  app.on("web-contents-created", (_event, contents) => {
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
          mainWindow?.webContents.send("web:open-tab", {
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
      // Page zoom keys while focus is inside a web card's page (Cmd/Ctrl + = - 0).
      contents.on("before-input-event", (event, input) => {
        if (input.type !== "keyDown") return;
        // Browser history keys: Cmd+[ / Cmd+] (macOS), Alt+← / Alt+→ (Windows/Linux).
        const isMac = process.platform === "darwin";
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
        mainWindow?.webContents.send("web:zoom", {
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

  // A reload (dev HMR, Cmd+R in dev, crash) starts a fresh renderer that
  // restores cards by spawning new PTYs — it can't reattach to the old ones.
  // Kill them, or every reload leaves the previous Claude/shell running.
  mainWindow.webContents.on("did-start-navigation", (details) => {
    if (!details.isMainFrame || details.isSameDocument) return;
    disposeAllTabs();
  });
  mainWindow.webContents.on("render-process-gone", () => {
    disposeAllTabs();
  });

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
  mainWindow?.webContents.send("term:cwd", { tabId, cwd });
}

/** Local interactive shell has a foreground/background child (command running). */
function localShellHasChildren(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    if (process.platform === "win32") {
      const ps = spawnSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}").Count -gt 0`,
        ],
        { encoding: "utf8", windowsHide: true, timeout: 1500 }
      );
      return (ps.stdout || "").trim().toLowerCase() === "true";
    }
    const out = spawnSync("pgrep", ["-P", String(pid)], {
      encoding: "utf8",
      timeout: 800,
    });
    return out.status === 0 && (out.stdout || "").trim().length > 0;
  } catch {
    return false;
  }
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

  const unsub = backend.onData((data) => {
    consumeOsc7(tab, data);
    appendScrollback(tab, data);
    // Renderer mounts xterm after open returns; buffer early banner/password prompts.
    if (!tab.ready) {
      tab.buffer.push(data);
      if (tab.buffer.length > 200) {
        tab.buffer = tab.buffer.slice(-100);
      }
      return;
    }
    mainWindow?.webContents.send("term:data", { tabId, data });
  });
  const unsubExit = backend.onExit(({ exitCode, signal }) => {
    const msg =
      `\r\n\x1b[90m[session ended: exit ${exitCode}` +
      (signal != null ? `, signal ${signal}` : "") +
      `]\x1b[0m\r\n`;
    appendScrollback(tab, msg);
    if (!tab.ready) {
      tab.buffer.push(msg);
      return;
    }
    mainWindow?.webContents.send("term:data", { tabId, data: msg });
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
  mainWindow?.webContents.send("fs:transfer-progress", payload);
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
    const srcResolved = path.resolve(src);
    const destResolved = path.resolve(dest);
    if (
      srcResolved === destReal ||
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

async function collectLocalMetrics(): Promise<TabMetrics> {
  const cpus = os.cpus();
  const load1 = os.loadavg()[0] ?? 0;
  const cores = cpus.length || 1;
  const cpuPct = Math.min(100, Math.round((load1 / cores) * 100));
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

type EditorReadResult =
  | { path: string; kind: "text"; content: string }
  | { path: string; kind: "image"; mime: string; dataUrl: string }
  | { error: string };

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\"'\"'`)}'`;
}

function imageMimeFromPath(filePath: string): string | null {
  const ext = path.extname(filePath).toLowerCase();
  return IMAGE_MIME_BY_EXT[ext] ?? null;
}

function looksBinary(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 8000));
  if (sample.includes(0)) return true;
  let weird = 0;
  for (const b of sample) {
    if (b === 9 || b === 10 || b === 13) continue;
    if (b < 32) weird += 1;
  }
  return weird > sample.length * 0.05;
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

async function readLocalTextFile(
  filePath?: string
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
    if (looksBinary(buf)) return { error: "binary" };
    return { path: target, kind: "text", content: buf.toString("utf8") };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

async function writeLocalTextFile(
  filePath: string | undefined,
  content: string
): Promise<{ ok: true; path: string } | { error: string }> {
  const target = path.resolve((filePath || "").trim());
  if (!target) return { error: "No path" };
  try {
    const bytes = Buffer.byteLength(content, "utf8");
    if (bytes > EDITOR_MAX_BYTES) return { error: "too_large" };
    await writeFile(target, content, "utf8");
    return { ok: true, path: target };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

async function readRemoteTextFile(
  backend: Backend,
  filePath?: string
): Promise<EditorReadResult> {
  const target = (filePath || "").trim();
  if (!target) return { error: "No path" };
  const q = shellSingleQuote(target);
  const mime = imageMimeFromPath(target);
  const maxBytes = mime ? IMAGE_MAX_BYTES : EDITOR_MAX_BYTES;
  try {
    // `test`/`[` do not accept `--`; a quoted path is enough.
    const probe = await backend.exec(
      `if [ -f ${q} ]; then wc -c < ${q}; else exit 41; fi`,
      { timeoutMs: 12_000, shell: "plain" }
    );
    if (probe.exitCode === 41) return { error: "Not a file" };
    const size = Number((probe.stdout || "").trim());
    if (Number.isFinite(size) && size > maxBytes) {
      return { error: "too_large" };
    }
    const result = await backend.exec(`base64 < ${q}`, {
      timeoutMs: 30_000,
      shell: "plain",
    });
    if (result.timedOut) return { error: "Read timed out" };
    if (result.exitCode != null && result.exitCode !== 0) {
      return {
        error: (result.stderr || "").trim() || "Read failed",
      };
    }
    const buf = Buffer.from((result.stdout || "").replace(/\s+/g, ""), "base64");
    if (mime) return toImageResult(target, mime, buf);
    if (looksBinary(buf)) return { error: "binary" };
    return { path: target, kind: "text", content: buf.toString("utf8") };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

async function writeRemoteTextFile(
  backend: Backend,
  filePath: string | undefined,
  content: string
): Promise<{ ok: true; path: string } | { error: string }> {
  const target = (filePath || "").trim();
  if (!target) return { error: "No path" };
  const bytes = Buffer.byteLength(content, "utf8");
  if (bytes > EDITOR_MAX_BYTES) return { error: "too_large" };
  const q = shellSingleQuote(target);
  const b64 = Buffer.from(content, "utf8").toString("base64");
  try {
    // Pipe base64 on stdin — do not put the body in argv. Windows
    // CreateProcess fails with spawn ENAMETOOLONG for medium/large files.
    const result = await backend.exec(
      `(base64 -d 2>/dev/null || base64 -D) > ${q}`,
      { timeoutMs: 30_000, stdin: b64, shell: "plain" }
    );
    if (result.timedOut) return { error: "Write timed out" };
    if (result.exitCode != null && result.exitCode !== 0) {
      return {
        error: (result.stderr || "").trim() || "Write failed",
      };
    }
    return { ok: true, path: target };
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
      scrollback: "",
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
          scrollback: "",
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
          scrollback: "",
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
    unregisterClaudeByTab(tabId);
  });

  ipcMain.handle("claude:detect", async () => ensureClaudeHost().detectClaudeCli());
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
      }
    ) => {
      const host = ensureClaudeHost();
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
        addDirs: Array.isArray(payload.addDirs)
          ? payload.addDirs.filter((d): d is string => typeof d === "string")
          : undefined,
      });
      if (!opened.ok) return { error: opened.error };
      const title =
        (typeof payload.title === "string" && payload.title.trim()) ||
        path.basename(payload.cwd) ||
        "Claude";
      tabs.set(opened.tabId, {
        id: opened.tabId,
        title,
        backend: opened.backend,
        ready: false,
        buffer: [],
        scrollback: "",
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
      };
      claudeSessions.set(cardId, record);
      claudeTabToCard.set(opened.tabId, cardId);
      return {
        tabId: opened.tabId,
        cardId,
        sessionId: opened.sessionId,
        title,
        cwd: record.cwd,
      };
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
      }
    ) => {
      const rec = claudeSessions.get(payload.cardId);
      if (!rec) return { ok: false as const };
      if (typeof payload.title === "string" && payload.title.trim()) {
        rec.title = payload.title.trim();
      }
      if (payload.status) rec.status = payload.status;
      return { ok: true as const };
    }
  );

  ipcMain.handle("claude:list-sessions", async () => {
    return {
      sessions: [...claudeSessions.values()].map((s) => ({
        cardId: s.cardId,
        tabId: s.tabId,
        title: s.title,
        cwd: s.cwd,
        sessionId: s.sessionId,
        status: s.status,
      })),
    };
  });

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

  ipcMain.handle("claude:list-transcripts", async () => {
    const onBoard = new Set(
      [...claudeSessions.values()].map((s) => s.sessionId.toLowerCase())
    );
    const sessions = listClaudeTranscripts().map((s) => ({
      ...s,
      onBoard: onBoard.has(s.id.toLowerCase()),
    }));
    return { sessions };
  });

  ipcMain.handle(
    "claude:delete-transcript",
    async (_e, sessionId: string) => {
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

  ipcMain.handle(
    "claude:send-to-session",
    async (
      _e,
      payload: { fromCardId?: string; toCardId: string; message: string }
    ) => {
      const message = typeof payload.message === "string" ? payload.message : "";
      if (!message.trim()) return { error: "empty message" };
      const target = claudeSessions.get(payload.toCardId);
      if (!target) return { error: "Session not found" };
      if (
        payload.fromCardId &&
        payload.fromCardId === target.cardId
      ) {
        return { error: "Cannot send to the same session" };
      }
      const paste = `\x1b[200~${message}\x1b[201~\r`;
      const tab = tabs.get(target.tabId);
      if (!tab?.backend) return { error: "Target session PTY is not available" };
      tab.backend.write(paste);
      return { ok: true as const };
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
      mainWindow?.webContents.send("term:data", { tabId, data });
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
    }
  );

  ipcMain.handle("settings:api-key-status", async () => {
    const key = await loadApiKey();
    return { hasKey: Boolean(key.trim()) };
  });

  ipcMain.handle("settings:set-api-key", async (_e, key: string) => {
    await saveApiKey(key.trim());
    return { ok: true as const };
  });

  ipcMain.handle("settings:clear-api-key", async () => {
    await clearApiKey();
    return { ok: true as const };
  });

  ipcMain.handle("settings:get", async () => appSettings);

  ipcMain.handle("board:get", async () => {
    try {
      const raw = await readFile(boardPath(), "utf8");
      return JSON.parse(raw) as unknown;
    } catch {
      return { cards: [], camera: { x: 0, y: 0, zoom: 1 } };
    }
  });

  ipcMain.handle("board:save", async (_e, state: unknown) => {
    await mkdir(dataDir(), { recursive: true });
    await writeFile(boardPath(), JSON.stringify(state, null, 2), "utf8");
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
      }
    ) => flowsStore.upsert(input)
  );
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

  ipcMain.handle(
    "settings:set-model",
    async (_e, modelId: string) => {
      await saveSettings({
        ...appSettings,
        modelId: modelId.trim() || "composer-2.5",
      });
      return appSettings;
    }
  );

  ipcMain.handle("settings:set-chat-mode", async (_e, chatMode: ChatMode) => {
    const mode = normalizeChatMode(chatMode);
    await saveSettings({ ...appSettings, chatMode: mode });
    applyChatModeToPolicy(mode);
    return appSettings;
  });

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

  ipcMain.handle("settings:list-models", async () => {
    const apiKey = await loadApiKey();
    return listModels(apiKey);
  });

  ipcMain.handle("usage:get-session", async () => sessionUsage);

  ipcMain.handle("usage:reset-session", async () => {
    sessionUsage = emptySessionUsage();
    return sessionUsage;
  });

  ipcMain.handle("usage:get-account", async () => {
    const apiKey = await loadApiKey();
    const usage = await fetchCursorAccountUsage(apiKey);
    return usage ? { ok: true as const, usage } : { ok: false as const };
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
    "shell:open-in-cursor",
    async (_e, targetPath?: string) => openPathInCursorApp(targetPath)
  );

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
      return collectRemoteMetrics(tab.backend as SshPtyBackend);
    }
    return collectLocalMetrics();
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

  ipcMain.handle("fs:read-file", async (_e, filePath?: string) => {
    return readLocalTextFile(filePath);
  });

  ipcMain.handle(
    "fs:write-file",
    async (_e, input: { path?: string; content?: string }) => {
      return writeLocalTextFile(input?.path, input?.content ?? "");
    }
  );

  ipcMain.handle(
    "fs:read-tab-file",
    async (_e, input: { tabId: string; path?: string }) => {
      const tab = tabs.get(input.tabId);
      if (!tab?.backend) return { error: "No tab" };
      if (tab.backend.target.kind === "local") {
        return readLocalTextFile(input.path);
      }
      return readRemoteTextFile(tab.backend, input.path);
    }
  );

  ipcMain.handle(
    "fs:write-tab-file",
    async (_e, input: { tabId: string; path?: string; content?: string }) => {
      const tab = tabs.get(input.tabId);
      if (!tab?.backend) return { error: "No tab" };
      if (tab.backend.target.kind === "local") {
        return writeLocalTextFile(input.path, input.content ?? "");
      }
      return writeRemoteTextFile(tab.backend, input.path, input.content ?? "");
    }
  );

  /** Copy Finder/OS paths into a local directory (recursive) with progress. */
  ipcMain.handle(
    "fs:copy-into",
    async (
      _e,
      input: { destDir: string; sources: string[]; transferId?: string }
    ) => {
      const destDir = (input.destDir || "").trim();
      const sources = (input.sources || [])
        .map((s) => s.trim())
        .filter(Boolean);
      const transferId = (input.transferId || "").trim() || newId();
      if (!destDir) return { error: "No destination" };
      if (!sources.length) return { error: "No files" };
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
        await rename(fromPath, toPath);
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
          await rename(fromPath, toPath);
          return { ok: true as const };
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }
      const q = (p: string) => `'${p.replace(/'/g, `'\"'\"'`)}'`;
      const result = await tab.backend.exec(
        `mv -- ${q(fromPath)} ${q(toPath)}`,
        { cwd: "~", timeoutMs: 30_000, shell: "plain" }
      );
      if (result.timedOut) return { error: "Rename timed out" };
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

  ipcMain.handle(
    "agent:send",
    async (
      _e,
      input: {
        tabId: string;
        message: string;
        images?: Array<{ data: string; mimeType: string }>;
        agentId?: string;
        agentStoreCwd?: string;
      }
    ) => {
      const tab = tabs.get(input.tabId);
      if (!tab?.backend) return { error: "No active terminal tab" };
      const backend = tab.backend;
      const apiKey = await loadApiKey();
      const runId = newId();
      const abort = new AbortController();
      activeAgentRuns.set(runId, abort);
      let countedUsage = false;
      let sawTerminalStatus = false;
      const images = Array.isArray(input.images)
        ? input.images
            .filter(
              (img) =>
                img &&
                typeof img.data === "string" &&
                img.data.trim() &&
                typeof img.mimeType === "string" &&
                img.mimeType.trim()
            )
            .slice(0, 5)
            .map((img) => ({
              data: img.data.trim(),
              mimeType: img.mimeType.trim(),
            }))
        : [];

      void (async () => {
        try {
          // Refresh cwd so the agent sees the path the user is actually in.
          if (backend.target.kind === "local") {
            await pollTabCwd(input.tabId);
          } else if (
            tab.lastCwd &&
            backend.target.kind === "ssh" &&
            "setCwd" in backend
          ) {
            backend.setCwd(tab.lastCwd);
          }
          const target = backend.target;
          const terminalTail = terminalTailForAgent(tab);
          const notes =
            target.kind === "ssh"
              ? `Active session is SSH (${target.hostLabel}). Remote working directory: ${target.cwd}. Shell proposes run on that remote host.`
              : `Active session is local. Working directory: ${target.cwd}.`;

          for await (const event of sendAgent({
            message: input.message,
            target,
            apiKey,
            modelId: appSettings.modelId,
            chatMode: appSettings.chatMode,
            locale: appSettings.locale,
            signal: abort.signal,
            images: images.length ? images : undefined,
            agentId: input.agentId?.trim() || undefined,
            agentStoreCwd: input.agentStoreCwd?.trim() || undefined,
            context: {
              notes,
              ...(terminalTail ? { terminalTail } : {}),
            },
          })) {
            if (abort.signal.aborted) break;

            if (
              event.type === "status" &&
              (event.status === "done" ||
                event.status === "error" ||
                event.status === "cancelled")
            ) {
              sawTerminalStatus = true;
            }

            if (event.type === "usage" && !countedUsage) {
              countedUsage = true;
              const totals = addUsage(event.usage, event.cost);
              mainWindow?.webContents.send("usage:updated", {
                last: event,
                session: totals,
              });
            }

            mainWindow?.webContents.send("agent:event", {
              runId,
              tabId: input.tabId,
              event,
            });

            if (event.type === "propose") {
              // Ask / Plan never execute shell proposes.
              if (appSettings.chatMode !== "agent") {
                continue;
              }
              if (abort.signal.aborted) break;

              const decision = await requestApproval(
                runId,
                input.tabId,
                event.action
              );
              if (abort.signal.aborted) break;
              policy.remember(event.action, decision);

              if (decision.type === "deny") {
                mainWindow?.webContents.send("agent:event", {
                  runId,
                  tabId: input.tabId,
                  event: {
                    type: "text",
                    text: `\nDenied.${decision.feedback ? ` Feedback: ${decision.feedback}` : ""}\n`,
                  },
                });
                continue;
              }

              if (!event.action.command) continue;
              if (policy.mode === "read-only" && event.action.effect !== "read") {
                continue;
              }
              if (abort.signal.aborted) break;

              // Echo into the visible terminal then also capture via exec for result card.
              backend.write(`\n# agent: ${event.action.command}\n`);
              const result = await backend.exec(event.action.command);
              if (abort.signal.aborted) break;
              const out = [
                result.stdout,
                result.stderr,
                result.timedOut
                  ? "[timed out]"
                  : `[exit ${result.exitCode}]`,
              ]
                .filter(Boolean)
                .join("");
              mainWindow?.webContents.send("agent:event", {
                runId,
                tabId: input.tabId,
                event: { type: "text", text: `\n${out}\n` },
              });
            }
          }

          if (abort.signal.aborted && !sawTerminalStatus) {
            mainWindow?.webContents.send("agent:event", {
              runId,
              tabId: input.tabId,
              event: {
                type: "status",
                status: "cancelled",
                detail: "Stopped",
              },
            });
          }
        } catch (err) {
          const cancelled =
            abort.signal.aborted ||
            (err instanceof Error && err.name === "AbortError");
          mainWindow?.webContents.send("agent:event", {
            runId,
            tabId: input.tabId,
            event: cancelled
              ? {
                  type: "status",
                  status: "cancelled",
                  detail: "Stopped",
                }
              : {
                  type: "status",
                  status: "error",
                  detail: err instanceof Error ? err.message : String(err),
                },
          });
        } finally {
          activeAgentRuns.delete(runId);
        }
      })();

      return { runId };
    }
  );

  ipcMain.handle(
    "agent:stop",
    async (_e, input?: { runId?: string; tabId?: string }) => {
      // Agent shell work uses detached exec, not the interactive PTY.
      // Do not write Ctrl+C here — on an idle prompt it only prints ^C / a new line.
      const result = stopAgentRuns(input?.runId);
      return { ok: true as const, ...result };
    }
  );

  ipcMain.handle(
    "agent:resolve-approval",
    async (
      _e,
      input: { runId: string; decision: ApprovalDecision }
    ) => {
      const pending = pendingApprovals.get(input.runId);
      if (!pending) return;
      pendingApprovals.delete(input.runId);
      pending.resolve(input.decision);
    }
  );

  ipcMain.handle("meeting:list", async () => listMeetings());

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

  ipcMain.handle("journal:backup-candidates", async () =>
    detectJournalBackupCandidates()
  );

  ipcMain.handle("journal:backup-list", async () => {
    const root = appSettings.journalBackupPath?.trim();
    if (!root) return [] as Awaited<ReturnType<typeof listJournalBackups>>;
    return listJournalBackups(root);
  });

  ipcMain.handle(
    "journal:backup-set",
    async (
      _e,
      input?: {
        enabled?: boolean;
        path?: string | null;
      }
    ) => {
      let enabled =
        typeof input?.enabled === "boolean"
          ? input.enabled
          : appSettings.journalBackupEnabled;
      let nextPath =
        input && "path" in input
          ? typeof input.path === "string" && input.path.trim()
            ? input.path.trim()
            : null
          : appSettings.journalBackupPath;

      if (enabled && !nextPath) {
        const first = detectJournalBackupCandidates()[0];
        nextPath = first?.path ?? null;
      }
      if (enabled && !nextPath) {
        enabled = false;
      }

      await saveSettings({
        ...appSettings,
        journalBackupEnabled: enabled,
        journalBackupPath: nextPath,
      });
      return appSettings;
    }
  );

  ipcMain.handle("journal:backup-now", async () => {
    if (!appSettings.journalBackupPath?.trim()) {
      return { error: "no_path" as const };
    }
    // Manual backup should work even if auto toggle is off, once a path is set.
    return runJournalBackupNow({ force: true });
  });

  ipcMain.handle(
    "journal:backup-restore",
    async (_e, input?: { path?: string }) => {
      const snap =
        typeof input?.path === "string" ? input.path.trim() : "";
      if (!snap) return { error: "not_found" as const };
      return restoreJournalBackup({
        snapshotPath: snap,
        backupRoot: appSettings.journalBackupPath,
      });
    }
  );

  ipcMain.handle(
    "journal:backup-delete",
    async (_e, input?: { path?: string }) =>
      deleteJournalBackup({
        snapshotPath: typeof input?.path === "string" ? input.path : "",
        backupRoot: appSettings.journalBackupPath,
      })
  );

  ipcMain.handle("journal:list", async () => listJournalNotes());
  ipcMain.handle("journal:folders-list", async () => listJournalFolders());
  ipcMain.handle("journal:folder-create", async (_e, name: string) =>
    createJournalFolder(name)
  );
  ipcMain.handle(
    "journal:folder-rename",
    async (_e, input: { id: string; name: string }) =>
      renameJournalFolder(input.id, input.name)
  );
  ipcMain.handle("journal:folder-delete", async (_e, id: string) =>
    deleteJournalFolder(id)
  );

  ipcMain.handle(
    "journal:create",
    async (
      _e,
      input?: {
        title?: string;
        date?: string;
        kind?: "memo" | "summary";
        range?: "day" | "week" | "selected";
        folderId?: string | null;
        body?: string;
      }
    ) => createJournalNote(input)
  );

  ipcMain.handle("journal:get", async (_e, id: string) => getJournalNote(id));

  ipcMain.handle(
    "journal:save",
    async (
      _e,
      input: {
        id: string;
        title?: string;
        date?: string;
        body?: string;
        folderId?: string | null;
      }
    ) => {
      const { id, ...patch } = input;
      return saveJournalNote(id, patch);
    }
  );

  ipcMain.handle("journal:delete", async (_e, id: string) =>
    deleteJournalNote(id)
  );

  ipcMain.handle(
    "journal:save-asset",
    async (
      _e,
      input: {
        noteId: string;
        mime: string;
        dataBase64: string;
        name?: string;
      }
    ) =>
      saveJournalAsset(input.noteId, {
        mime: input.mime,
        dataBase64: input.dataBase64,
        name: input.name,
      })
  );

  ipcMain.handle(
    "journal:summarize",
    async (
      _e,
      input:
        | { mode: "note"; id: string }
        | { mode: "selected"; ids: string[] }
        | { mode: "day"; date?: string }
        | { mode: "week"; date?: string }
    ) => {
      const locale = appSettings.locale;
      let prompt = "";
      let summaryDate = localDateKey();
      let summaryRange: "day" | "week" | "selected" = "day";
      let summaryTitle = "";
      let summaryFolderId: string | null | undefined;

      if (input.mode === "note") {
        const note = await getJournalNote(input.id);
        if (!note) return { error: "not_found" };
        const body = note.body.trim();
        if (!body) return { error: "no_content" };
        summaryDate = note.meta.date;
        summaryRange = "day";
        summaryFolderId = note.meta.folderId ?? null;
        summaryTitle =
          locale === "ko"
            ? `요약 · ${note.meta.title}`
            : `Summary · ${note.meta.title}`;
        prompt =
          locale === "ko"
            ? [
                "아래 업무 메모(마크다운)를 한국어로 요약하세요.",
                "마크다운만 출력하세요. 도구를 쓰지 마세요.",
                "",
                `# ${note.meta.title}`,
                `날짜: ${note.meta.date}`,
                "",
                body,
                "",
                "포함할 내용:",
                "- 한 줄 개요",
                "- 핵심 포인트",
                "- 할 일 / 후속",
                "- 미결 사항",
              ].join("\n")
            : [
                "Summarize the work memo (markdown) below.",
                "Reply with markdown only. Do not use tools.",
                "",
                `# ${note.meta.title}`,
                `Date: ${note.meta.date}`,
                "",
                body,
                "",
                "Include:",
                "- One-line overview",
                "- Key points",
                "- Follow-ups / todos",
                "- Open questions",
              ].join("\n");
      } else if (input.mode === "selected") {
        const ids = Array.isArray(input.ids) ? input.ids : [];
        const notes = await listJournalNotesByIds(ids);
        const withBody = notes.filter((n) => n.body.trim());
        if (!withBody.length) return { error: "no_content" };
        summaryDate = localDateKey();
        summaryRange = "selected";
        const folderIds = new Set(
          withBody.map((n) => n.meta.folderId || "").filter(Boolean)
        );
        summaryFolderId =
          folderIds.size === 1 ? [...folderIds][0] || null : null;
        const n = withBody.length;
        summaryTitle =
          locale === "ko"
            ? `선택 요약 · ${n}개`
            : `Selection summary · ${n}`;
        const bundle = withBody
          .map(
            (note) =>
              `## ${note.meta.date} · ${note.meta.title}\n\n${note.body.trim()}`
          )
          .join("\n\n---\n\n");
        prompt =
          locale === "ko"
            ? [
                "선택한 업무 메모들을 한국어로 요약하세요.",
                "마크다운만 출력하세요. 도구를 쓰지 마세요.",
                "",
                bundle,
                "",
                "포함할 내용:",
                "- 한 줄 개요",
                "- 메모별/테마별 핵심",
                "- 할 일 / 후속",
                "- 미결 사항",
              ].join("\n")
            : [
                "Summarize the selected work memos.",
                "Reply with markdown only. Do not use tools.",
                "",
                bundle,
                "",
                "Include:",
                "- One-line overview",
                "- Key points by memo/theme",
                "- Follow-ups / todos",
                "- Open questions",
              ].join("\n");
      } else if (input.mode === "day") {
        summaryDate = (input.date || localDateKey()).trim() || localDateKey();
        summaryRange = "day";
        const memos = await listJournalMemosInRange(summaryDate, summaryDate);
        const withBody = memos.filter((n) => n.body.trim());
        if (!withBody.length) return { error: "no_content" };
        summaryTitle =
          locale === "ko"
            ? `일일 요약 · ${summaryDate}`
            : `Daily summary · ${summaryDate}`;
        const bundle = withBody
          .map((n) => `## ${n.meta.title}\n\n${n.body.trim()}`)
          .join("\n\n---\n\n");
        prompt =
          locale === "ko"
            ? [
                `${summaryDate} 하루치 업무 메모들을 한국어로 요약하세요.`,
                "마크다운만 출력하세요. 도구를 쓰지 마세요.",
                "",
                bundle,
                "",
                "포함할 내용:",
                "- 하루 한 줄 개요",
                "- 한 일 / 진행",
                "- 결정·블로커",
                "- 내일로 넘길 일",
              ].join("\n")
            : [
                `Summarize the work memos for ${summaryDate}.`,
                "Reply with markdown only. Do not use tools.",
                "",
                bundle,
                "",
                "Include:",
                "- One-line day overview",
                "- Done / in progress",
                "- Decisions & blockers",
                "- Carry-over for tomorrow",
              ].join("\n");
      } else {
        const anchor = (input.date || localDateKey()).trim() || localDateKey();
        const parts = anchor.split("-").map(Number);
        const y = parts[0] || new Date().getFullYear();
        const m = (parts[1] || 1) - 1;
        const d = parts[2] || 1;
        const { from, to } = localWeekRange(new Date(y, m, d));
        summaryDate = from;
        summaryRange = "week";
        const memos = await listJournalMemosInRange(from, to);
        const withBody = memos.filter((n) => n.body.trim());
        if (!withBody.length) return { error: "no_content" };
        summaryTitle =
          locale === "ko"
            ? `주간 요약 · ${from} ~ ${to}`
            : `Weekly summary · ${from} ~ ${to}`;
        const bundle = withBody
          .map(
            (n) => `## ${n.meta.date} · ${n.meta.title}\n\n${n.body.trim()}`
          )
          .join("\n\n---\n\n");
        prompt =
          locale === "ko"
            ? [
                `${from} ~ ${to} 주간 업무 메모들을 한국어로 요약하세요.`,
                "마크다운만 출력하세요. 도구를 쓰지 마세요.",
                "",
                bundle,
                "",
                "포함할 내용:",
                "- 주간 한 줄 개요",
                "- 요일/테마별 하이라이트",
                "- 완료·진행·블로커",
                "- 다음 주 우선순위",
              ].join("\n")
            : [
                `Summarize the work memos for the week ${from} ~ ${to}.`,
                "Reply with markdown only. Do not use tools.",
                "",
                bundle,
                "",
                "Include:",
                "- One-line week overview",
                "- Highlights by day/theme",
                "- Done / in progress / blockers",
                "- Next-week priorities",
              ].join("\n");
      }

      const printed = await runClaudePrint({ prompt });
      if (!printed.ok) {
        return { error: printed.error };
      }
      const summary = printed.text.trim();
      if (!summary) return { error: "empty" };

      if (input.mode === "note" || input.mode === "selected") {
        const saved = await createJournalNote({
          title: summaryTitle,
          date: summaryDate,
          kind: "summary",
          range: summaryRange,
          folderId: summaryFolderId ?? null,
          body: summary,
        });
        return { ok: true as const, note: saved };
      }

      const saved = await upsertJournalSummary({
        date: summaryDate,
        range: summaryRange as "day" | "week",
        title: summaryTitle,
        body: summary,
      });
      return { ok: true as const, note: saved };
    }
  );
}

function requestApproval(
  runId: string,
  tabId: string,
  action: ProposedAction
): Promise<ApprovalDecision> {
  if (!policy.needsApproval(action)) {
    return Promise.resolve({ type: "allow-once" });
  }
  return new Promise((resolve) => {
    pendingApprovals.set(runId, { resolve, action, tabId });
    mainWindow?.webContents.send("agent:approval", { runId, tabId, action });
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
]);

app.whenReady().then(async () => {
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

  configureWinOpenSsh();
  sessionStore = new SessionStore(dataDir());
  await sessionStore.load();
  appSettings = await loadSettings();
  applyChatModeToPolicy(appSettings.chatMode);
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
      mainWindow?.webContents.send("flows:event", event);
    },
  });
  registerIpc();
  inboxService = createInboxService({
    dataDir: dataDir(),
    appVersion: app.getVersion(),
    send: (channel, payload) => mainWindow?.webContents.send(channel, payload),
    listClaudeSessions: () => [...claudeSessions.values()],
    writeToTab: (tabId, data) => {
      const tab = tabs.get(tabId);
      if (!tab?.backend) return false;
      tab.backend.write(data);
      return true;
    },
  });
  registerInboxIpc(ipcMain, inboxService);
  registerPotomonIpc(
    ipcMain,
    createPotomonService({
      dataDir: dataDir(),
      appVersion: app.getVersion(),
      send: (channel, payload) => mainWindow?.webContents.send(channel, payload),
      // 수신함이 같은 서버에 붙어 있으면 그 소켓을 같이 쓴다(접속자 목록에 한 번만)
      shared: inboxService.shared,
    })
  );
  try {
    await ensureClaudeHost().startServer();
  } catch (err) {
    console.warn("[claude-host] hook server failed to start", err);
  }
  buildApplicationMenu();
  createWindow();
  initAutoUpdater(() => mainWindow);
  void maybeRunScheduledJournalBackup();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

let journalBackupQuitStarted = false;
app.on("before-quit", (e) => {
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

app.on("window-all-closed", () => {
  disposeAllTabs();
  claudeSessions.clear();
  claudeTabToCard.clear();
  claudeHost?.stop();
  claudeHost = null;
  if (process.platform !== "darwin") app.quit();
});

process.on("uncaughtException", (err) => {
  dialog.showErrorBox("Drift error", err.message);
});
