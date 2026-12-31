import type { RemoteStatus } from "../src/shared/remote-core";
import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { PipelineRun, PipelineStageKey } from "./pipelines";
import type { ClaudeModelCatalog } from "./claude-models";
import type { EditorReadResult, EditorWriteOptions, EditorWriteResult, TransferResult } from "../src/shared/editor-file";
import type { CodexModel } from "../src/shared/codex-models";
import type { GeminiModelOption } from "../src/shared/gemini-models";
import type {
  RecorderEvent,
  RecorderSnapshot,
  StartResult as MeetingRecStartResult,
} from "./meeting-recorder";
import type {
  AppLocale,
  AppSettings,
  BoardSizeId,
  FlowDef,
  FlowEvent,
  FlowStep,
  LocalShellId,
  SavedSession,
} from "@drift/core";

export type PermissionStatus = { supported: boolean; screen: boolean; accessibility: boolean };

export type DesktopApi = {
  /** Node process.platform from the preload (darwin | win32 | linux | …). */
  platform: NodeJS.Platform;
  getSessions: () => Promise<SavedSession[]>;
  saveSession: (
    input: Omit<SavedSession, "id" | "createdAt" | "updatedAt"> & {
      id?: string;
    }
  ) => Promise<SavedSession>;
  deleteSession: (id: string) => Promise<boolean>;
  importSshConfig: () => Promise<{
    sessions: SavedSession[];
    created: number;
    updated: number;
    found: number;
    missingConfig: boolean;
  }>;

  createLocalTab: () => Promise<{ tabId: string; title: string }>;
  startLocalPty: (
    tabId: string,
    size: { cols: number; rows: number; cwd?: string }
  ) => Promise<{ ok: true } | { error: string }>;
  openLocal: (size?: {
    cols: number;
    rows: number;
    cwd?: string;
  }) => Promise<{ tabId: string; title: string } | { error: string }>;
  openSsh: (
    sessionId: string,
    size?: { cols: number; rows: number }
  ) => Promise<
    | { tabId: string; title: string; kind?: "ssh"; label?: string }
    | { error: string }
  >;
  detectClaude: () => Promise<
    | { ok: true; path: string; source: "path" | "bundled" }
    | { ok: false; error: string }
  >;
  /** Models the installed `claude` CLI offers in `/model`; null if unknown. */
  getClaudeModels: () => Promise<ClaudeModelCatalog | null>;
  /** Models the installed `codex` CLI offers; empty if unknown. */
  getCodexModels: () => Promise<CodexModel[]>;
  /** Models the installed `gemini` CLI offers; empty if unknown. */
  getGeminiModels: () => Promise<GeminiModelOption[]>;
  onClaudeModelsChanged: (cb: (catalog: ClaudeModelCatalog) => void) => () => void;
  openClaude: (input: {
    cwd: string;
    cardId?: string;
    sessionId?: string;
    title?: string;
    cols?: number;
    rows?: number;
    /** Single-line prompt submitted when the new session starts. */
    initialPrompt?: string;
    /** Extra folders Claude may read/write (--add-dir). */
    addDirs?: string[];
    /** Folders Claude may only read, without a folder-trust prompt. */
    readDirs?: string[];
    /** Sub-agent brief named in the card's system prompt. */
    subagentBrief?: string;
    /** Claude only: start without the file-editing tools. */
    readOnly?: boolean;
    /** Run Codex / Gemini CLI in the card instead of Claude Code. */
    agent?: "codex" | "gemini";
    /** Gemini card: model to start with. */
    agentModel?: string;
  }) => Promise<
    | {
        tabId: string;
        cardId: string;
        sessionId: string;
        title: string;
        cwd: string;
      }
    | { error: string }
  >;
  updateClaudeSession: (input: {
    cardId: string;
    title?: string;
    status?: "idle" | "running" | "waiting" | "done" | "error";
    local?: boolean;
  }) => Promise<{ ok: boolean }>;
  listClaudeProjects: (input?: { extraCwds?: string[] }) => Promise<{
    folders: Array<{
      path: string;
      branch?: string;
      worktreeOf?: string;
      changes?: number;
      ahead?: number;
      behind?: number;
      upstream?: boolean;
      detachedAt?: string;
      op?: {
        kind: "rebase" | "merge" | "cherry-pick" | "revert";
        step?: number;
        total?: number;
      };
      trusted?: boolean;
      listedInClaude?: boolean;
    }>;
  }>;
  readGitGraph: (input: {
    repo: string;
    scope: "main" | "all";
    limit?: number;
  }) => Promise<import("./git-graph").GitGraph | { error: string }>;
  readGitPeek: (input: {
    repo: string;
  }) => Promise<
    | (import("./git-graph").GitPeek & { pr: import("./git-prs").BranchPr | null })
    | null
  >;
  readGitPrs: (input: {
    repo: string;
    force?: boolean;
  }) => Promise<Record<string, import("./git-prs").BranchPr> | null>;
  readGitCommit: (input: {
    repo: string;
    hash: string;
  }) => Promise<import("./git-commit").CommitDetail | { error: string }>;
  readGitFileDiff: (input: {
    repo: string;
    hash: string;
    path: string;
    oldPath?: string;
  }) => Promise<{ diff: string; truncated: boolean } | { error: string }>;
  findGitCommitSession: (input: {
    hash: string;
    subject: string;
    at: number;
    paths: string[];
  }) => Promise<import("./git-commit").CommitSession | null>;
  readGitChanges: (input: {
    repo: string;
  }) => Promise<import("./git-changes").GitChanges>;
  stageGitPaths: (input: {
    repo: string;
    paths: string[];
    unstage?: boolean;
  }) => Promise<{ ok: true } | { error: string }>;
  discardGitPaths: (input: {
    repo: string;
    paths: string[];
  }) => Promise<{ ok: true } | { error: string }>;
  commitGitStaged: (input: {
    repo: string;
    message: string;
  }) => Promise<{ ok: true; hash: string } | { error: string }>;
  readGitChangeDiff: (input: {
    repo: string;
    path: string;
    side: "staged" | "unstaged";
    untracked?: boolean;
  }) => Promise<{ diff: string; truncated: boolean } | { error: string }>;
  suggestGitMessage: (input: {
    repo: string;
  }) => Promise<{ message: string } | { error: string }>;
  resolveGitConflictFile: (input: {
    repo: string;
    path: string;
    side: "current" | "incoming";
  }) => Promise<{ ok: true } | { error: string }>;
  abortGitMerge: (input: { repo: string }) => Promise<{ ok: true } | { error: string }>;
  resolveGitConflictAI: (input: {
    repo: string;
    path: string;
    currentLabel: string;
    incomingLabel: string;
    current: string;
    incoming: string;
    before: string;
    after: string;
  }) => Promise<{ text: string } | { error: string }>;
  listClaudeTranscripts: () => Promise<{
    sessions: Array<{
      agent: "claude" | "codex" | "gemini";
      id: string;
      cwd: string;
      title: string;
      at: number;
      onBoard: boolean;
    }>;
  }>;
  deleteClaudeTranscript: (
    sessionId: string,
    agent?: "claude" | "codex" | "gemini"
  ) => Promise<{ ok: true; path: string } | { error: string }>;
  forgetClaudeProject: (
    folderPath: string
  ) => Promise<{ ok: true; removed: string[] } | { error: string }>;
  listPipelines: () => Promise<PipelineRun[]>;
  createPipeline: (input: {
    sourcePath: string;
    cwd: string | null;
  }) => Promise<{ run: PipelineRun } | { error: string }>;
  savePipeline: (run: PipelineRun) => Promise<PipelineRun>;
  deletePipeline: (id: string) => Promise<{ ok: true }>;
  pipelineOutputInfo: (input: {
    id: string;
    key: PipelineStageKey;
  }) => Promise<{ exists: boolean; mtimeMs?: number; size?: number }>;
  exportPipelinePlan: (input: {
    id: string;
    destDir: string;
  }) => Promise<{ ok: true; path: string; masked: number } | { error: string }>;
  pickPipelineSpec: () => Promise<string | null>;
  getClaudeMcpConfig: (cwd: string | null) => Promise<{
    servers: Array<{
      name: string;
      scope: "local" | "project" | "user" | "drift";
      type: string;
      target: string;
      envKeys: string[];
      disabled?: boolean;
    }>;
  }>;
  checkClaudeMcpHealth: (cwd: string | null) => Promise<
    | {
        ok: true;
        servers: Array<{
          name: string;
          target: string;
          state: "connected" | "auth" | "failed" | "unknown";
          detail?: string;
        }>;
      }
    | { ok: false; error: string }
  >;
  loginClaudeMcp: (
    cwd: string | null,
    name: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  logoutClaudeMcp: (
    cwd: string | null,
    name: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  resolveGitRoot: (cwd: string) => Promise<{ root: string | null }>;
  listGitBranches: (
    repo: string
  ) => Promise<{ branches: string[]; current: string | null }>;
  previewWorktree: (input: {
    repo: string;
    branch: string;
  }) => Promise<{ path: string } | { error: string }>;
  addWorktree: (input: {
    repo: string;
    branch: string;
    baseRef?: string;
  }) => Promise<{ path: string } | { error: string }>;
  removeWorktree: (
    worktreePath: string
  ) => Promise<{ ok: true } | { error: string }>;
  /** Flows Drift suggests under a Claude card once its turn ends (empty = hide). */
  onClaudeNextSteps: (
    cb: (payload: {
      cardId: string;
      picks: Array<{
        flowId: string;
        name: string;
        stage: "test" | "deploy" | "verify";
        reason:
          | { kind: "edited"; count: number }
          | { kind: "deploy"; days?: number }
          | { kind: "verify" };
        lastOk?: boolean;
        main: boolean;
      }>;
    }) => void
  ) => () => void;
  claudeNextFeedback: (input: {
    cardId: string;
    flowId: string;
    stage: "test" | "deploy" | "verify";
    action: "accept" | "dismiss";
  }) => Promise<void>;
  /** Codex plan usage from its newest session log (null = none yet). */
  getCodexUsage: () => Promise<import("./codex-usage").CodexUsage | null>;
  /** Who the local `claude` / `codex` CLI is signed in as. */
  getAccountStatus: () => Promise<
    Record<"claude" | "codex", import("./account-status").AccountStatus>
  >;
  /** Is the Codex / Gemini CLI installed? (install = the command to suggest) */
  detectAgent: (
    agent: "codex" | "gemini"
  ) => Promise<{ ok: true; path: string } | { ok: false; error: string; install: string }>;
  /** Claude asks something on a card (question or approval). */
  onClaudePrompt: (
    cb: (prompt: import("../src/shared/claude-prompts-core").ClaudePrompt) => void
  ) => () => void;
  onClaudePromptClosed: (cb: (payload: { cardId: string; id: string }) => void) => () => void;
  answerClaudePrompt: (
    id: string,
    answer: import("../src/shared/claude-prompts-core").ClaudePromptAnswer
  ) => Promise<boolean>;
  /** The user answered in the terminal instead. */
  dismissClaudePrompts: (cardId: string) => Promise<void>;
  claudeCommands: (cwd: string) => Promise<{ name: string; description: string }[]>;
  readClaudeChat: (
    cardId: string,
    sessionId: string,
    rev: string,
    agent?: "codex" | "gemini",
    pages?: number
  ) => Promise<import("../src/shared/claude-chat-core").ChatSnapshot | null>;
  onClaudeHook: (
    cb: (payload: {
      cardId: string;
      event: string;
      status: "idle" | "running" | "waiting" | "done" | "error";
      raw?: unknown;
      editedFile?: string;
      agent?: "codex" | "gemini";
      /** Codex / Gemini session id to save on the card for resume. */
      agentSessionId?: string;
    }) => void
  ) => () => void;
  getClaudeUsageCache: () => Promise<{
    fiveHour?: { usedPercent: number; resetsAt?: number };
    sevenDay?: { usedPercent: number; resetsAt?: number };
    updatedAt: number;
  } | null>;
  /** OS notification clicked → focus that Claude card. */
  onClaudeFocusCard: (cb: (cardId: string) => void) => () => void;
  /** Claude used a board card (PDF/web tool): animate the link. */
  onBoardAiActivity: (
    cb: (payload: { fromCardId: string; tool: string; hint?: string }) => void
  ) => () => void;
  /** One Claude session sent a message to another: animate the handoff. */
  onBoardHandoff: (
    cb: (payload: { fromCardId: string; toCardId: string }) => void
  ) => () => void;
  onClaudeUsage: (
    cb: (payload: {
      cardId: string;
      fiveHour?: { usedPercent: number; resetsAt?: number };
      sevenDay?: { usedPercent: number; resetsAt?: number };
      contextPercent?: number | null;
      costUsd?: number;
      contextTokens?: number;
      contextSize?: number;
      linesAdded?: number;
      linesRemoved?: number;
      durationMs?: number;
      apiDurationMs?: number;
      modelId?: string;
      modelLabel?: string;
      effortLevel?: string;
      updatedAt: number;
    }) => void
  ) => () => void;
  closeTab: (tabId: string) => Promise<void>;
  /** Local PTY only: true when the shell has a child process running. */
  isTabBusy: (tabId: string) => Promise<boolean>;
  readyTerminal: (tabId: string) => Promise<void>;
  /** Fire-and-forget PTY write — avoids per-keystroke invoke round-trips. */
  writeTerminal: (tabId: string, data: string) => void;
  resizeTerminal: (
    tabId: string,
    cols: number,
    rows: number
  ) => Promise<void>;
  onTerminalData: (
    cb: (payload: { tabId: string; data: string }) => void
  ) => () => void;
  getTabCwd: (tabId: string) => Promise<{ cwd: string | null }>;
  onTerminalCwd: (
    cb: (payload: { tabId: string; cwd: string }) => void
  ) => () => void;

  getSettings: () => Promise<AppSettings>;
  setLocale: (locale: AppLocale) => Promise<AppSettings>;
  setLocalShell: (shell: LocalShellId) => Promise<AppSettings>;
  setBoardSize: (size: BoardSizeId) => Promise<AppSettings>;
  setChristmasTheme: (enabled: boolean) => Promise<AppSettings>;
  setChristmasSnow: (patch: {
    amount?: number;
    speed?: number;
    smooth?: boolean;
  }) => Promise<AppSettings>;
  setAutumnTheme: (enabled: boolean) => Promise<AppSettings>;
  setAutumnLeaves: (patch: {
    amount?: number;
    speed?: number;
  }) => Promise<AppSettings>;
  setSakuraTheme: (enabled: boolean) => Promise<AppSettings>;
  setSakuraPetals: (patch: {
    amount?: number;
    speed?: number;
  }) => Promise<AppSettings>;
  setRainTheme: (enabled: boolean) => Promise<AppSettings>;
  setRain: (patch: {
    amount?: number;
    speed?: number;
  }) => Promise<AppSettings>;
  setFirefliesTheme: (enabled: boolean) => Promise<AppSettings>;
  setFireflies: (patch: {
    amount?: number;
    speed?: number;
  }) => Promise<AppSettings>;
  listLocalShells: () => Promise<{
    platform: string;
    current: LocalShellId;
    shells: Array<{
      id: LocalShellId;
      available: boolean;
      path: string | null;
    }>;
  }>;
  getBoard: () => Promise<unknown>;
  saveBoard: (state: unknown) => Promise<{ ok: true }>;
  listAutomations: () => Promise<import("./automations").AutomationsState>;
  upsertAutomation: (
    input: import("./automations").AutomationInput
  ) => Promise<import("./automations").AutomationsState>;
  setAutomationEnabled: (
    id: string,
    enabled: boolean
  ) => Promise<import("./automations").AutomationsState>;
  removeAutomation: (id: string) => Promise<import("./automations").AutomationsState>;
  runAutomation: (id: string) => Promise<{ ok: boolean; error?: string }>;
  dismissAutomationMissed: (
    id: string
  ) => Promise<import("./automations").AutomationsState>;
  automationsRendererReady: () => Promise<{ ok: true }>;
  onAutomationsChanged: (
    cb: (state: import("./automations").AutomationsState) => void
  ) => () => void;
  onAutomationOpenCard: (
    cb: (req: import("./automations").AutomationCardRequest) => void
  ) => () => void;
  onAutomationFocus: (cb: (automationId: string) => void) => () => void;
  listFlows: () => Promise<FlowDef[]>;
  getFlow: (id: string) => Promise<FlowDef | null>;
  upsertFlow: (input: {
    id?: string;
    name: string;
    steps: FlowStep[];
    folder?: string | null;
    tags?: string[] | null;
  }) => Promise<FlowDef>;
  deleteFlow: (id: string) => Promise<{ ok: boolean }>;
  listFlowTags: () => Promise<import("@drift/core").FlowTag[]>;
  saveFlowTag: (input: {
    id?: string;
    name: string;
    color?: string;
  }) => Promise<import("@drift/core").FlowTag | { error: "name_required" | "name_taken" | "not_found" }>;
  deleteFlowTag: (id: string) => Promise<{ ok: boolean }>;
  setFlowTags: (input: { flowId: string; tags: string[] }) => Promise<FlowDef | null>;
  exportFlowText: (
    ref: string | { name: string; steps: FlowStep[] }
  ) => Promise<string | null>;
  importFlowText: (
    text: string
  ) => Promise<
    { flow: FlowDef; missingSessions: number } | { error: "not-a-flow" }
  >;
  readClipboardText: () => Promise<string>;
  runFlow: (input: {
    flowId: string;
    cardId?: string;
  }) => Promise<{ runId: string } | { error: string }>;
  approveFlowStep: (input: {
    runId: string;
    stepId: string;
  }) => Promise<{ ok: true } | { error: string }>;
  abortFlow: (runId?: string) => Promise<{ stopped: string[] }>;
  writeFlowStdin: (input: {
    runId: string;
    data: string;
  }) => Promise<{ ok: true } | { error: string }>;
  onFlowEvent: (cb: (event: FlowEvent) => void) => () => void;
  /** Claude asked (MCP flow_run) to place a Flow card on the board and run it there. */
  onFlowMcpOpen: (
    cb: (req: { reqId: string; flowId: string }) => void
  ) => () => void;
  flowMcpOpened: (
    reqId: string,
    result: { cardId: string } | { error: string }
  ) => void;
  /** Claude asked (MCP session_create) to open a new Claude card beside it. */
  onClaudeMcpCreate: (
    cb: (req: { reqId: string; sourceCardId: string; cwd: string; title: string; prompt: string; agent?: "codex" | "gemini" }) => void
  ) => () => void;
  claudeMcpCreated: (
    reqId: string,
    result: { cardId: string } | { error: string }
  ) => void;

  openExternal: (url: string) => Promise<{ ok: boolean }>;
  openPath: (
    targetPath: string
  ) => Promise<{ ok: true } | { ok: false; error?: string }>;
  /** Code editors installed on this machine (icon = data URL). */
  listEditors: () => Promise<Array<{ id: string; name: string; icon?: string }>>;
  /** Open a local folder in an installed editor. */
  openInEditor: (
    editorId: string,
    targetPath: string
  ) => Promise<{ ok: true } | { ok: false; error?: string }>;
  onShortcut: (
    cb: (payload: { action: string; index?: number }) => void
  ) => () => void;
  getPathForFile: (file: File) => string;
  getHomeDir: () => Promise<string>;
  pickDirectory: (opts?: {
    title?: string;
    defaultPath?: string;
  }) => Promise<string | null>;
  listSshIdentities: () => Promise<
    Array<{ path: string; label: string; hasPublicKey: boolean }>
  >;
  defaultSshIdentity: () => Promise<string | null>;
  pickSshIdentity: () => Promise<string | null>;
  readSshPublicKey: (
    identityPath: string
  ) => Promise<
    { ok: true; content: string; path: string } | { ok: false; reason: string }
  >;
  copySshPublicKey: (
    identityPath: string
  ) => Promise<
    | { ok: true; path: string }
    | { ok: false; reason: string }
  >;
  writeClipboardText: (text: string) => Promise<{ ok: boolean }>;
  generateSshIdentity: (nameHint?: string) => Promise<
    | { ok: true; path: string; publicKeyPath: string }
    | { ok: false; reason: string; detail?: string }
  >;
  getSshPasswordStatus: (
    sessionId: string
  ) => Promise<{ hasPassword: boolean }>;
  setSshPassword: (
    sessionId: string,
    password: string
  ) => Promise<{ ok: true } | { ok: false; reason: string }>;
  clearSshPassword: (sessionId: string) => Promise<{ ok: true }>;
  installSshPublicKey: (input: {
    sessionId?: string;
    identityPath: string;
    password?: string;
    session?: {
      name?: string;
      host: string;
      user: string;
      port?: number;
      proxyJump?: string;
    };
  }) => Promise<
    { ok: true } | { ok: false; reason: string; detail?: string }
  >;
  getLocalMetrics: () => Promise<{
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
  }>;
  getTabMetrics: (tabId?: string) => Promise<{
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
  }>;
  getIndentConfig: (filePath: string) => Promise<import("./editor-config").IndentConfig>;
  searchFiles: (input: {
    id: number;
    root: string;
    query: string;
    mode: "content" | "name";
    caseSensitive?: boolean;
    regex?: boolean;
    wholeWord?: boolean;
  }) => Promise<import("./file-search").SearchResult>;
  listDir: (dirPath?: string) => Promise<{
    path: string;
    home?: string;
    entries: Array<{
      name: string;
      path: string;
      kind: "dir" | "file";
      size?: number;
    }>;
    error?: string;
  }>;
  listTabDir: (
    tabId: string,
    dirPath?: string
  ) => Promise<{
    path: string;
    home?: string;
    entries: Array<{
      name: string;
      path: string;
      kind: "dir" | "file";
      size?: number;
    }>;
    error?: string;
  }>;
  readFile: (filePath: string, encoding?: string) => Promise<EditorReadResult>;
  /** OCR one rendered PDF page (macOS Vision); cached per file + page. */
  ocrPdfPage: (input: {
    path: string;
    page: number;
    png: string;
  }) => Promise<
    | { lines: Array<{ t: string; x: number; y: number; w: number; h: number }> }
    | { unsupported: true }
    | { error: string }
  >;
  /** Save a PDF area crop (PNG data URL) to a file; returns its path. */
  savePdfArea: (png: string) => Promise<{ path: string } | { error: string }>;
  /** Raw bytes of a local spreadsheet (board sheet cards). */
  readSheet: (
    filePath: string
  ) => Promise<
    ({ path: string; data: Uint8Array } & import("./sheet-file").SheetMeta) | { error: string }
  >;
  /** Write a sheet card's cell edits back to the file. */
  writeSheet: (
    req: import("./sheet-file").SheetSaveRequest
  ) => Promise<import("./sheet-file").SheetSaveResult>;
  /** Raw bytes of a local PDF (board PDF cards). */
  readPdf: (
    filePath: string
  ) => Promise<{ path: string; data: Uint8Array } | { error: string }>;
  /** 3D card: current GLB + manifest of a stored model (electron/model3d-engine.ts). */
  model3dRead: (
    modelId: string
  ) => Promise<{ manifest: import("../src/shared/model3d-types").Model3dManifest; data: Uint8Array } | { error: string }>;
  model3dRevert: (
    modelId: string,
    n: number
  ) => Promise<import("../src/shared/model3d-types").Model3dManifest | { error: string }>;
  /** Save dialog, then write the model for web / game / raw use. */
  model3dExport: (
    modelId: string,
    target: "web" | "game" | "raw"
  ) => Promise<{ path: string; bytes: number } | { canceled: true } | { error: string }>;
  writeFile: (
    filePath: string,
    content: string,
    opts?: EditorWriteOptions
  ) => Promise<EditorWriteResult>;
  readTabFile: (tabId: string, filePath: string, encoding?: string) => Promise<EditorReadResult>;
  writeTabFile: (
    tabId: string,
    filePath: string,
    content: string,
    opts?: EditorWriteOptions
  ) => Promise<EditorWriteResult>;
  /** Names of editor documents with unsaved changes (asked about on close/quit). */
  setEditorDirty: (names: string[]) => void;
  copyFilesInto: (
    destDir: string,
    sources: string[],
    transferId?: string,
    overwrite?: boolean
  ) => Promise<TransferResult>;
  uploadFilesToTab: (
    tabId: string,
    destDir: string,
    sources: string[],
    transferId?: string,
    overwrite?: boolean
  ) => Promise<TransferResult>;
  downloadFilesFromTab: (
    tabId: string,
    destDir: string,
    sources: string[],
    transferId?: string,
    overwrite?: boolean
  ) => Promise<TransferResult>;
  renamePath: (
    fromPath: string,
    toPath: string
  ) => Promise<{ ok?: true; error?: string }>;
  deletePath: (targetPath: string) => Promise<{ ok?: true; error?: string }>;
  createPath: (path: string, kind: "file" | "dir", tabId?: string) => Promise<{ path?: string; error?: string }>;
  pastePath: (from: string, toDir: string, move: boolean, tabId?: string) => Promise<{ path?: string; error?: string }>;
  revealPath: (path: string) => Promise<void>;
  renameTabPath: (
    tabId: string,
    fromPath: string,
    toPath: string
  ) => Promise<{ ok?: true; error?: string }>;
  deleteTabPath: (
    tabId: string,
    targetPath: string
  ) => Promise<{ ok?: true; error?: string }>;
  onTransferProgress: (
    cb: (payload: {
      transferId: string;
      percent: number;
      transferred: number;
      total: number;
      currentName?: string;
    }) => void
  ) => () => void;

  /** Page zoom changed inside a board web card (keyboard in the guest page). */
  onWebZoom: (
    cb: (payload: { webContentsId: number; factor: number }) => void
  ) => () => void;

  /** A link inside a web card asked to open as a new tab. */
  onWebOpenTab: (
    cb: (payload: { webContentsId: number; url: string }) => void
  ) => () => void;

  /** Claude web control: requests from main (list/open/cursor/active/confirm). */
  onWebAiRequest: (
    cb: (req: { reqId: string; type: string; payload: any }) => void
  ) => () => void;
  webAiReply: (reqId: string, result: unknown) => void;
  /** Developer tools for a web card's page, or for the app window when null. */
  toggleDevTools: (webContentsId: number | null) => void;
  /** Bounce the Dock icon (macOS) / flash the taskbar when the app is in the background. */
  requestAttention: () => void;

  getAppVersion: () => Promise<{ version: string; packaged: boolean }>;
  checkForUpdate: () => Promise<
    | {
        ok: true;
        versionInfo: string | null;
        available: boolean;
        update: {
          version: string;
          currentVersion: string;
          releaseName?: string | null;
          releaseNotes?: string | null;
        } | null;
      }
    | { ok: false; reason: "dev" | "error"; message?: string }
  >;
  downloadUpdate: () => Promise<
    | { ok: true }
    | { ok: false; reason: "dev" | "error"; message?: string }
  >;
  installUpdate: () => Promise<
    | { ok: true; version: string | null }
    | { ok: false; reason: "dev" | "error"; message?: string }
  >;
  dismissUpdate: (version: string) => Promise<{ ok: true }>;
  onUpdateAvailable: (
    cb: (payload: {
      version: string;
      currentVersion: string;
      releaseName?: string | null;
      releaseNotes?: string | null;
    }) => void
  ) => () => void;
  onUpdateProgress: (
    cb: (payload: {
      percent: number;
      bytesPerSecond: number;
      transferred: number;
      total: number;
    }) => void
  ) => () => void;
  onUpdateDownloaded: (
    cb: (payload: { version: string; currentVersion: string }) => void
  ) => () => void;
  onUpdateError: (cb: (payload: { message: string }) => void) => () => void;

  listMeetings: () => Promise<
    Array<{
      id: string;
      title: string;
      createdAt: string;
      updatedAt: string;
      durationMs: number;
      status: "idle" | "recording" | "paused" | "done";
      hasAudio: boolean;
      hasTranscript: boolean;
      hasNotes: boolean;
      hasSummary: boolean;
    }>
  >;
  createMeeting: (title?: string) => Promise<{
    meta: {
      id: string;
      title: string;
      createdAt: string;
      updatedAt: string;
      durationMs: number;
      status: "idle" | "recording" | "paused" | "done";
      hasAudio: boolean;
      hasTranscript: boolean;
      hasNotes: boolean;
      hasSummary: boolean;
    };
    transcript: string;
    notes: string;
    summary: string;
    audioPath: string | null;
  }>;
  getMeeting: (id: string) => Promise<{
    meta: {
      id: string;
      title: string;
      createdAt: string;
      updatedAt: string;
      durationMs: number;
      status: "idle" | "recording" | "paused" | "done";
      hasAudio: boolean;
      hasTranscript: boolean;
      hasNotes: boolean;
      hasSummary: boolean;
    };
    transcript: string;
    notes: string;
    summary: string;
    audioPath: string | null;
  } | null>;
  saveMeeting: (input: {
    id: string;
    title?: string;
    durationMs?: number;
    status?: "idle" | "recording" | "paused" | "done";
    transcript?: string;
    notes?: string;
    summary?: string;
  }) => Promise<{
    meta: {
      id: string;
      title: string;
      createdAt: string;
      updatedAt: string;
      durationMs: number;
      status: "idle" | "recording" | "paused" | "done";
      hasAudio: boolean;
      hasTranscript: boolean;
      hasNotes: boolean;
      hasSummary: boolean;
    };
    transcript: string;
    notes: string;
    summary: string;
    audioPath: string | null;
  } | null>;
  saveMeetingAudio: (
    id: string,
    data: ArrayBuffer | Uint8Array
  ) => Promise<{
    meta: {
      id: string;
      title: string;
      createdAt: string;
      updatedAt: string;
      durationMs: number;
      status: "idle" | "recording" | "paused" | "done";
      hasAudio: boolean;
      hasTranscript: boolean;
      hasNotes: boolean;
      hasSummary: boolean;
    };
    transcript: string;
    notes: string;
    summary: string;
    audioPath: string | null;
  } | null>;
  deleteMeeting: (id: string) => Promise<{ ok: true }>;
  /** Native recorder in main: mic (+ system audio) → audio.wav + live Whisper. */
  startMeetingRecording: (
    id: string,
    opts?: { systemAudio?: boolean }
  ) => Promise<MeetingRecStartResult>;
  pauseMeetingRecording: (id: string) => Promise<boolean>;
  resumeMeetingRecording: (id: string) => Promise<boolean>;
  stopMeetingRecording: (
    id: string
  ) => Promise<{ ok: true; durationMs: number } | { ok: false }>;
  getMeetingRecorderState: () => Promise<RecorderSnapshot[]>;
  onMeetingRecorderEvent: (cb: (ev: RecorderEvent) => void) => () => void;
  exportMeeting: (
    id: string
  ) => Promise<
    | { ok: true; path: string }
    | { ok: false; canceled?: boolean; error?: string }
  >;
  summarizeMeeting: (
    id: string
  ) => Promise<
    | {
        ok: true;
        summary: string;
        meeting: {
          meta: {
            id: string;
            title: string;
            createdAt: string;
            updatedAt: string;
            durationMs: number;
            status: "idle" | "recording" | "paused" | "done";
            hasAudio: boolean;
            hasTranscript: boolean;
            hasNotes: boolean;
            hasSummary: boolean;
          };
          transcript: string;
          notes: string;
          summary: string;
          audioPath: string | null;
        } | null;
        runId: string;
      }
    | { error: string; runId?: string }
  >;
  onJournalChanged: (cb: () => void) => () => void;
  searchJournalNotes: (query: string) => Promise<Array<{ id: string; snippet: string }>>;
  listJournalNotes: () => Promise<
    Array<{
      id: string;
      title: string;
      date: string;
      kind: "memo" | "summary";
      range?: "day" | "week" | "selected";
      folderId?: string | null;
      createdAt: string;
      updatedAt: string;
    }>
  >;
  createJournalNote: (input?: {
    title?: string;
    date?: string;
    kind?: "memo" | "summary";
    range?: "day" | "week" | "selected";
    folderId?: string | null;
    body?: string;
  }) => Promise<{
    meta: {
      id: string;
      title: string;
      date: string;
      kind: "memo" | "summary";
      range?: "day" | "week" | "selected";
      folderId?: string | null;
      createdAt: string;
      updatedAt: string;
    };
    body: string;
  }>;
  getJournalNote: (id: string) => Promise<{
    meta: {
      id: string;
      title: string;
      date: string;
      kind: "memo" | "summary";
      range?: "day" | "week" | "selected";
      folderId?: string | null;
      createdAt: string;
      updatedAt: string;
    };
    body: string;
  } | null>;
  saveJournalNote: (input: {
    id: string;
    title?: string;
    date?: string;
    body?: string;
    folderId?: string | null;
  }) => Promise<{
    meta: {
      id: string;
      title: string;
      date: string;
      kind: "memo" | "summary";
      range?: "day" | "week" | "selected";
      folderId?: string | null;
      createdAt: string;
      updatedAt: string;
    };
    body: string;
  } | null>;
  deleteJournalNote: (id: string) => Promise<{ ok: true }>;
  listJournalFolders: () => Promise<
    Array<{ id: string; name: string; createdAt: string; updatedAt: string }>
  >;
  createJournalFolder: (
    name: string
  ) => Promise<{ id: string; name: string; createdAt: string; updatedAt: string }>;
  renameJournalFolder: (input: {
    id: string;
    name: string;
  }) => Promise<{
    id: string;
    name: string;
    createdAt: string;
    updatedAt: string;
  } | null>;
  deleteJournalFolder: (id: string) => Promise<{ ok: true }>;
  saveJournalAsset: (input: {
    noteId: string;
    mime: string;
    dataBase64: string;
    name?: string;
  }) => Promise<{ ok: true; relativePath: string } | { error: string }>;
  listJournalBackupCandidates: () => Promise<
    Array<{ id: string; label: string; root: string; path: string }>
  >;
  listJournalBackups: () => Promise<
    Array<{
      id: string;
      path: string;
      exportedAt: string;
      appVersion?: string;
    }>
  >;
  setJournalBackup: (input: {
    enabled?: boolean;
    path?: string | null;
  }) => Promise<AppSettings>;
  runJournalBackup: () => Promise<
    | { ok: true; path: string; exportedAt: string }
    | { error: string }
  >;
  restoreJournalBackup: (input: {
    path: string;
  }) => Promise<{ ok: true } | { error: string }>;
  deleteJournalBackup: (input: {
    path: string;
  }) => Promise<{ ok: true } | { error: string }>;
  summarizeJournal: (
    input:
      | { mode: "note"; id: string }
      | { mode: "selected"; ids: string[] }
      | { mode: "day"; date?: string }
      | { mode: "week"; date?: string }
  ) => Promise<
    | {
        ok: true;
        note: {
          meta: {
            id: string;
            title: string;
            date: string;
            kind: "memo" | "summary";
            range?: "day" | "week" | "selected";
            folderId?: string | null;
            createdAt: string;
            updatedAt: string;
          };
          body: string;
        };
        runId?: string;
      }
    | { error: string; runId?: string }
  >;
  potomon: PotomonBridge;
  inbox: InboxBridge;
  handoff: HandoffBridge;
  subagent: SubagentBridge;
  remote: RemoteBridge;
  permissions: {
    status: () => Promise<PermissionStatus>;
    request: (kind: "screen" | "accessibility") => Promise<PermissionStatus>;
  };
};

// Phone access (electron/remote/control.ts)
export type RemoteBridge = {
  status: () => Promise<RemoteStatus>;
  setEnabled: (enabled: boolean) => Promise<RemoteStatus>;
  setPush: (on: boolean) => Promise<RemoteStatus>;
  /** A one-time link and its QR image; null while the server is not listening. */
  pair: () => Promise<{ url: string; qr: string } | null>;
  /** The QR was closed without being used. */
  cancelPair: () => Promise<void>;
  setDeviceNotify: (deviceId: string, on: boolean) => Promise<RemoteStatus>;
  /** false: the notification could not be sent. */
  testNotify: (deviceId: string) => Promise<boolean>;
  revoke: (deviceId: string) => Promise<RemoteStatus>;
  onStatus: (cb: (status: RemoteStatus) => void) => () => void;
  /** cardId → the accessory its mascot wears on the Mac. */
  setLooks: (accessories: Record<string, string>) => Promise<void>;
};

// 넘기기 (electron/handoff.ts 와 짝)
export type HandoffBridge = {
  /** 출발 카드 대화를 인계 브리프로 요약 (claude -p) */
  draft: (sourceCardId: string) => Promise<{ ok: true; brief: string } | { error: string }>;
  save: (input: { sourceCardId: string; brief: string }) => Promise<{ ok: true; path: string; dir: string } | { error: string }>;
  /** 기존 카드 입력칸에 붙여넣고 Enter */
  deliver: (input: { targetCardId: string; text: string }) => Promise<{ ok: true } | { error: string }>;
};

// "+ 서브" (electron/subagent-ipc.ts 와 짝)
export type SubagentBridge = {
  /** 부모 세션 대화 기록의 꼬리 (토큰 없이 로컬로 정리) */
  parentContext: (
    cardId: string
  ) => Promise<{ ok: true; brief: string } | { error: string }>;
  /** 자식 세션 요약 + git diff --stat */
  childSummary: (input: { cardId: string; includeDiff?: boolean }) => Promise<
    { ok: true; summary: string; diffStat: string } | { error: string }
  >;
};

// 수신함 (electron/inbox/service.ts 와 짝). 상태는 onEvent("state") 로 통째로 온다.
export type InboxBridge = {
  state: () => Promise<any>;
  refresh: () => Promise<any>;
  reconnect: () => Promise<any>;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  /** 지시서를 Claude 카드 입력칸에 넣는다. run = 넣고 Enter 까지 */
  deliver: (id: string, cardId: string, run: boolean, intoChat?: boolean) => Promise<{ ok: true; text?: string } | { error: string }>;
  sessions: () => Promise<Array<{ cardId: string; title: string; cwd: string; status: string }>>;
  upload: (req: { channels: string[]; name: string; text: string; to?: string[] }) => Promise<any>;
  /** 받는 사람 선택 창의 결과. null = 취소 */
  pickResult: (reqId: string, choice: { ids: string[]; channels: string[] } | null) => Promise<void>;
  setPrefs: (p: Record<string, unknown>) => Promise<void>;
  /** version: 접속자 목록·서버에 보낼 버전 (비우면 Drift 앱 버전). 토큰을 비우면 이전 토큰을 쓴다 */
  setServerConfig: (url: string, token: string, version?: string) => Promise<any>;
  clearServerConfig: () => Promise<any>;
  /** 다른 팀 채널에 묻기 (답은 [질문·답] 탭에 온다) */
  ask: (channel: string, question: string) => Promise<{ result: string; id?: string } | { error: string }>;
  qaRefresh: () => Promise<any>;
  /** 글을 Claude 카드 입력칸에 넣는다. run = Enter 까지 */
  deliverText: (cardId: string, text: string, run: boolean) => Promise<{ ok: true } | { error: string }>;
  onEvent: (cb: (ev: string, data: any) => void) => () => void;
};

// 포켓몬 대전 탭 (electron/potomon/service.ts 와 짝)
// 포켓몬 게임 탭 (electron/potomon/service.ts 와 짝). 동작은 act(이름, ...인자) 하나로 부른다(서버가 이름표를 확인한다).
export type PotomonBridge = {
  state: () => Promise<any>;
  act: (name: string, ...args: unknown[]) => Promise<any>;
  /** 숨김 IP PC 인지 (이 PC 에서는 게임을 보이지 않는다) */
  hiddenPc: () => Promise<boolean>;
  sprite: (speciesID: number, shiny: boolean, back: boolean) => Promise<string | null>;
  speciesName: (speciesID: number) => Promise<string | null>;
  choose: (move: number) => void;
  chat: (text: string) => void;
  surrender: () => void;
  leave: () => void;
  /** 서버·성장·대전 이벤트 구독. 해제 함수를 돌려준다. */
  onEvent: (cb: (ev: string, data: any) => void) => () => void;
};

const api: DesktopApi = {
  platform: process.platform,
  getSessions: () => ipcRenderer.invoke("sessions:list"),
  saveSession: (input) => ipcRenderer.invoke("sessions:save", input),
  deleteSession: (id) => ipcRenderer.invoke("sessions:delete", id),
  importSshConfig: () => ipcRenderer.invoke("sessions:import-ssh-config"),

  createLocalTab: () => ipcRenderer.invoke("term:create-local-tab"),
  startLocalPty: (tabId, size) =>
    ipcRenderer.invoke("term:start-local", { tabId, ...size }),
  openLocal: (size) => ipcRenderer.invoke("term:open-local", size),
  openSsh: (sessionId, size) =>
    ipcRenderer.invoke("term:open-ssh", sessionId, size),
  detectClaude: () => ipcRenderer.invoke("claude:detect"),
  getClaudeModels: () => ipcRenderer.invoke("claude:models"),
  getCodexModels: () => ipcRenderer.invoke("codex:models"),
  getGeminiModels: () => ipcRenderer.invoke("gemini:models"),
  onClaudeModelsChanged: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, catalog: ClaudeModelCatalog) =>
      cb(catalog);
    ipcRenderer.on("claude:models-changed", listener);
    return () => ipcRenderer.removeListener("claude:models-changed", listener);
  },
  openClaude: (input) => ipcRenderer.invoke("claude:open", input),
  detectAgent: (agent) => ipcRenderer.invoke("agent:detect", agent),
  getCodexUsage: () => ipcRenderer.invoke("codex:usage"),
  getAccountStatus: () => ipcRenderer.invoke("accounts:status"),
  updateClaudeSession: (input) =>
    ipcRenderer.invoke("claude:update-session", input),
  listClaudeProjects: (input) =>
    ipcRenderer.invoke("claude:list-projects", input ?? {}),
  readGitGraph: (input) => ipcRenderer.invoke("git:graph", input),
  readGitCommit: (input) => ipcRenderer.invoke("git:commit", input),
  readGitPrs: (input) => ipcRenderer.invoke("git:prs", input),
  readGitPeek: (input) => ipcRenderer.invoke("git:peek", input),
  readGitFileDiff: (input) => ipcRenderer.invoke("git:file-diff", input),
  findGitCommitSession: (input) => ipcRenderer.invoke("git:commit-session", input),
  readGitChanges: (input) => ipcRenderer.invoke("git:changes", input),
  stageGitPaths: (input) => ipcRenderer.invoke("git:stage", input),
  discardGitPaths: (input) => ipcRenderer.invoke("git:discard", input),
  commitGitStaged: (input) => ipcRenderer.invoke("git:commit-staged", input),
  readGitChangeDiff: (input) => ipcRenderer.invoke("git:change-diff", input),
  suggestGitMessage: (input) => ipcRenderer.invoke("git:suggest-message", input),
  resolveGitConflictFile: (input) => ipcRenderer.invoke("git:resolve-file", input),
  abortGitMerge: (input) => ipcRenderer.invoke("git:merge-abort", input),
  resolveGitConflictAI: (input) => ipcRenderer.invoke("git:resolve-ai", input),
  listClaudeTranscripts: () => ipcRenderer.invoke("claude:list-transcripts"),
  deleteClaudeTranscript: (sessionId, agent) =>
    ipcRenderer.invoke("claude:delete-transcript", sessionId, agent),
  forgetClaudeProject: (folderPath) =>
    ipcRenderer.invoke("claude:forget-project", folderPath),
  listPipelines: () => ipcRenderer.invoke("pipeline:list"),
  createPipeline: (input) => ipcRenderer.invoke("pipeline:create", input),
  savePipeline: (run) => ipcRenderer.invoke("pipeline:save", run),
  deletePipeline: (id) => ipcRenderer.invoke("pipeline:delete", id),
  pipelineOutputInfo: (input) => ipcRenderer.invoke("pipeline:output-info", input),
  exportPipelinePlan: (input) => ipcRenderer.invoke("pipeline:export", input),
  pickPipelineSpec: () => ipcRenderer.invoke("pipeline:pick-spec"),
  getClaudeMcpConfig: (cwd) => ipcRenderer.invoke("claude:mcp-config", cwd),
  checkClaudeMcpHealth: (cwd) => ipcRenderer.invoke("claude:mcp-health", cwd),
  loginClaudeMcp: (cwd, name) => ipcRenderer.invoke("claude:mcp-login", cwd, name),
  logoutClaudeMcp: (cwd, name) => ipcRenderer.invoke("claude:mcp-logout", cwd, name),
  resolveGitRoot: (cwd) => ipcRenderer.invoke("git:resolve-root", cwd),
  listGitBranches: (repo) => ipcRenderer.invoke("git:branches", repo),
  previewWorktree: (input) => ipcRenderer.invoke("git:worktree-preview", input),
  addWorktree: (input) => ipcRenderer.invoke("git:worktree-add", input),
  removeWorktree: (worktreePath) =>
    ipcRenderer.invoke("git:worktree-remove", worktreePath),
  onClaudeNextSteps: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, payload: Parameters<typeof cb>[0]) =>
      cb(payload);
    ipcRenderer.on("claude:next-steps", listener);
    return () => ipcRenderer.removeListener("claude:next-steps", listener);
  },
  claudeNextFeedback: (input) => ipcRenderer.invoke("claude:next-feedback", input),
  onClaudePrompt: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, prompt: Parameters<typeof cb>[0]) =>
      cb(prompt);
    ipcRenderer.on("claude:prompt", listener);
    return () => ipcRenderer.removeListener("claude:prompt", listener);
  },
  onClaudePromptClosed: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, payload: Parameters<typeof cb>[0]) =>
      cb(payload);
    ipcRenderer.on("claude:prompt-closed", listener);
    return () => ipcRenderer.removeListener("claude:prompt-closed", listener);
  },
  answerClaudePrompt: (id, answer) => ipcRenderer.invoke("claude:prompt-answer", id, answer),
  dismissClaudePrompts: (cardId) => ipcRenderer.invoke("claude:prompt-dismiss", cardId),
  claudeCommands: (cwd) => ipcRenderer.invoke("claude:commands", cwd),
  readClaudeChat: (cardId, sessionId, rev, agent, pages) => ipcRenderer.invoke("claude:chat", cardId, sessionId, rev, agent, pages),
  onClaudeHook: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: {
        cardId: string;
        event: string;
        status: "idle" | "running" | "waiting" | "done" | "error";
        raw?: unknown;
        editedFile?: string;
        agent?: "codex" | "gemini";
        agentSessionId?: string;
      }
    ) => cb(payload);
    ipcRenderer.on("claude:hook", listener);
    return () => ipcRenderer.removeListener("claude:hook", listener);
  },
  getClaudeUsageCache: () => ipcRenderer.invoke("claude:get-usage-cache"),
  onClaudeFocusCard: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, cardId: string) => cb(cardId);
    ipcRenderer.on("claude:focus-card", listener);
    return () => ipcRenderer.removeListener("claude:focus-card", listener);
  },
  onClaudeUsage: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: {
        cardId: string;
        fiveHour?: { usedPercent: number; resetsAt?: number };
        sevenDay?: { usedPercent: number; resetsAt?: number };
        contextPercent?: number | null;
        costUsd?: number;
        contextTokens?: number;
        contextSize?: number;
        linesAdded?: number;
        linesRemoved?: number;
        durationMs?: number;
        apiDurationMs?: number;
        modelId?: string;
        modelLabel?: string;
        effortLevel?: string;
        updatedAt: number;
      }
    ) => cb(payload);
    ipcRenderer.on("claude:usage", listener);
    return () => ipcRenderer.removeListener("claude:usage", listener);
  },
  onBoardAiActivity: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: { fromCardId: string; tool: string; hint?: string }
    ) => cb(payload);
    ipcRenderer.on("board:ai-activity", listener);
    return () => ipcRenderer.removeListener("board:ai-activity", listener);
  },
  onBoardHandoff: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: { fromCardId: string; toCardId: string }
    ) => cb(payload);
    ipcRenderer.on("board:handoff", listener);
    return () => ipcRenderer.removeListener("board:handoff", listener);
  },
  closeTab: (tabId) => ipcRenderer.invoke("term:close", tabId),
  isTabBusy: (tabId) => ipcRenderer.invoke("term:is-busy", tabId),
  readyTerminal: (tabId) => ipcRenderer.invoke("term:ready", tabId),
  writeTerminal: (tabId, data) => {
    ipcRenderer.send("term:write", { tabId, data });
  },
  resizeTerminal: (tabId, cols, rows) =>
    ipcRenderer.invoke("term:resize", { tabId, cols, rows }),
  onTerminalData: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: { tabId: string; data: string }
    ) => cb(payload);
    ipcRenderer.on("term:data", listener);
    return () => ipcRenderer.removeListener("term:data", listener);
  },
  getTabCwd: (tabId) => ipcRenderer.invoke("term:get-cwd", tabId),
  onTerminalCwd: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: { tabId: string; cwd: string }
    ) => cb(payload);
    ipcRenderer.on("term:cwd", listener);
    return () => ipcRenderer.removeListener("term:cwd", listener);
  },

  getSettings: () => ipcRenderer.invoke("settings:get"),
  setLocale: (locale) => ipcRenderer.invoke("settings:set-locale", locale),
  setLocalShell: (shell) =>
    ipcRenderer.invoke("settings:set-local-shell", shell),
  setBoardSize: (size) => ipcRenderer.invoke("settings:set-board-size", size),
  setChristmasTheme: (enabled) =>
    ipcRenderer.invoke("settings:set-christmas-theme", enabled),
  setChristmasSnow: (patch) =>
    ipcRenderer.invoke("settings:set-christmas-snow", patch),
  setAutumnTheme: (enabled) =>
    ipcRenderer.invoke("settings:set-autumn-theme", enabled),
  setAutumnLeaves: (patch) =>
    ipcRenderer.invoke("settings:set-autumn-leaves", patch),
  setSakuraTheme: (enabled) =>
    ipcRenderer.invoke("settings:set-sakura-theme", enabled),
  setSakuraPetals: (patch) =>
    ipcRenderer.invoke("settings:set-sakura-petals", patch),
  setRainTheme: (enabled) =>
    ipcRenderer.invoke("settings:set-rain-theme", enabled),
  setRain: (patch) => ipcRenderer.invoke("settings:set-rain", patch),
  setFirefliesTheme: (enabled) =>
    ipcRenderer.invoke("settings:set-fireflies-theme", enabled),
  setFireflies: (patch) => ipcRenderer.invoke("settings:set-fireflies", patch),
  listLocalShells: () => ipcRenderer.invoke("settings:list-local-shells"),
  getBoard: () => ipcRenderer.invoke("board:get"),
  saveBoard: (state) => ipcRenderer.invoke("board:save", state),
  listAutomations: () => ipcRenderer.invoke("automations:list"),
  upsertAutomation: (input) => ipcRenderer.invoke("automations:upsert", input),
  setAutomationEnabled: (id, enabled) =>
    ipcRenderer.invoke("automations:set-enabled", id, enabled),
  removeAutomation: (id) => ipcRenderer.invoke("automations:remove", id),
  runAutomation: (id) => ipcRenderer.invoke("automations:run", id),
  dismissAutomationMissed: (id) => ipcRenderer.invoke("automations:dismiss-missed", id),
  automationsRendererReady: () => ipcRenderer.invoke("automations:renderer-ready"),
  onAutomationsChanged: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, state: import("./automations").AutomationsState) => cb(state);
    ipcRenderer.on("automations:changed", listener);
    return () => ipcRenderer.removeListener("automations:changed", listener);
  },
  onAutomationOpenCard: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, req: import("./automations").AutomationCardRequest) => cb(req);
    ipcRenderer.on("automations:open-card", listener);
    return () => ipcRenderer.removeListener("automations:open-card", listener);
  },
  onAutomationFocus: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, id: string) => cb(id);
    ipcRenderer.on("automations:focus", listener);
    return () => ipcRenderer.removeListener("automations:focus", listener);
  },
  listFlows: () => ipcRenderer.invoke("flows:list"),
  getFlow: (id) => ipcRenderer.invoke("flows:get", id),
  upsertFlow: (input) => ipcRenderer.invoke("flows:upsert", input),
  deleteFlow: (id) => ipcRenderer.invoke("flows:delete", id),
  listFlowTags: () => ipcRenderer.invoke("flows:tags"),
  saveFlowTag: (input) => ipcRenderer.invoke("flows:tag-save", input),
  deleteFlowTag: (id) => ipcRenderer.invoke("flows:tag-delete", id),
  setFlowTags: (input) => ipcRenderer.invoke("flows:set-tags", input),
  exportFlowText: (ref) => ipcRenderer.invoke("flows:export-text", ref),
  importFlowText: (text) => ipcRenderer.invoke("flows:import-text", text),
  readClipboardText: () => ipcRenderer.invoke("clipboard:read-text"),
  runFlow: (input) => ipcRenderer.invoke("flows:run", input),
  approveFlowStep: (input) => ipcRenderer.invoke("flows:approve", input),
  abortFlow: (runId) => ipcRenderer.invoke("flows:abort", runId),
  writeFlowStdin: (input) => ipcRenderer.invoke("flows:stdin", input),
  onFlowMcpOpen: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      req: { reqId: string; flowId: string }
    ) => cb(req);
    ipcRenderer.on("flows:mcp-open", listener);
    return () => ipcRenderer.removeListener("flows:mcp-open", listener);
  },
  flowMcpOpened: (reqId, result) => {
    ipcRenderer.send("flows:mcp-opened", { reqId, result });
  },
  onClaudeMcpCreate: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      req: { reqId: string; sourceCardId: string; cwd: string; title: string; prompt: string; agent?: "codex" | "gemini" }
    ) => cb(req);
    ipcRenderer.on("claude:mcp-create", listener);
    return () => ipcRenderer.removeListener("claude:mcp-create", listener);
  },
  claudeMcpCreated: (reqId, result) => {
    ipcRenderer.send("claude:mcp-created", { reqId, result });
  },
  onFlowEvent: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, event: FlowEvent) =>
      cb(event);
    ipcRenderer.on("flows:event", listener);
    return () => ipcRenderer.removeListener("flows:event", listener);
  },

  openExternal: (url) => ipcRenderer.invoke("shell:open-external", url),
  openPath: (targetPath) => ipcRenderer.invoke("shell:open-path", targetPath),
  listEditors: () => ipcRenderer.invoke("shell:list-editors"),
  openInEditor: (editorId, targetPath) =>
    ipcRenderer.invoke("shell:open-in-editor", editorId, targetPath),
  onShortcut: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: { action: string; index?: number }
    ) => cb(payload);
    ipcRenderer.on("app:shortcut", listener);
    return () => ipcRenderer.removeListener("app:shortcut", listener);
  },
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return "";
    }
  },
  getHomeDir: () => ipcRenderer.invoke("fs:home"),
  pickDirectory: (opts) => ipcRenderer.invoke("fs:pick-directory", opts),
  listSshIdentities: () => ipcRenderer.invoke("ssh:list-identities"),
  defaultSshIdentity: () => ipcRenderer.invoke("ssh:default-identity"),
  pickSshIdentity: () => ipcRenderer.invoke("ssh:pick-identity"),
  readSshPublicKey: (identityPath) =>
    ipcRenderer.invoke("ssh:read-public-key", identityPath),
  copySshPublicKey: (identityPath) =>
    ipcRenderer.invoke("ssh:copy-public-key", identityPath),
  writeClipboardText: (text) =>
    ipcRenderer.invoke("clipboard:write-text", text),
  generateSshIdentity: (nameHint) =>
    ipcRenderer.invoke("ssh:generate-identity", nameHint),
  getSshPasswordStatus: (sessionId) =>
    ipcRenderer.invoke("ssh:password-status", sessionId),
  setSshPassword: (sessionId, password) =>
    ipcRenderer.invoke("ssh:set-password", { sessionId, password }),
  clearSshPassword: (sessionId) =>
    ipcRenderer.invoke("ssh:clear-password", sessionId),
  installSshPublicKey: (input) =>
    ipcRenderer.invoke("ssh:install-public-key", input),
  getLocalMetrics: () => ipcRenderer.invoke("metrics:local"),
  getTabMetrics: (tabId) => ipcRenderer.invoke("metrics:tab", tabId),
  getIndentConfig: (filePath) => ipcRenderer.invoke("fs:indent-config", filePath),
  searchFiles: (input) => ipcRenderer.invoke("fs:search", input),
  listDir: (dirPath) => ipcRenderer.invoke("fs:list", dirPath),
  listTabDir: (tabId, dirPath) =>
    ipcRenderer.invoke("fs:list-tab", { tabId, dirPath }),
  readFile: (filePath, encoding) => ipcRenderer.invoke("fs:read-file", filePath, encoding),
  readPdf: (filePath) => ipcRenderer.invoke("fs:read-pdf", filePath),
  readSheet: (filePath) => ipcRenderer.invoke("fs:read-sheet", filePath),
  writeSheet: (req) => ipcRenderer.invoke("fs:write-sheet", req),
  model3dRead: (modelId) => ipcRenderer.invoke("model3d:read", modelId),
  model3dRevert: (modelId, n) => ipcRenderer.invoke("model3d:revert", modelId, n),
  model3dExport: (modelId, target) => ipcRenderer.invoke("model3d:export", modelId, target),
  savePdfArea: (png) => ipcRenderer.invoke("pdf:save-area", png),
  ocrPdfPage: (input) => ipcRenderer.invoke("pdf:ocr", input),
  writeFile: (filePath, content, opts) =>
    ipcRenderer.invoke("fs:write-file", { ...opts, path: filePath, content }),
  readTabFile: (tabId, filePath, encoding) =>
    ipcRenderer.invoke("fs:read-tab-file", { tabId, path: filePath, encoding }),
  writeTabFile: (tabId, filePath, content, opts) =>
    ipcRenderer.invoke("fs:write-tab-file", { ...opts, tabId, path: filePath, content }),
  setEditorDirty: (names) => ipcRenderer.send("editor:dirty", names),
  copyFilesInto: (destDir, sources, transferId, overwrite) =>
    ipcRenderer.invoke("fs:copy-into", { destDir, sources, transferId, overwrite }),
  uploadFilesToTab: (tabId, destDir, sources, transferId, overwrite) =>
    ipcRenderer.invoke("fs:upload-tab", { tabId, destDir, sources, transferId, overwrite }),
  downloadFilesFromTab: (tabId, destDir, sources, transferId, overwrite) =>
    ipcRenderer.invoke("fs:download-tab", { tabId, destDir, sources, transferId, overwrite }),
  renamePath: (fromPath, toPath) =>
    ipcRenderer.invoke("fs:rename", { fromPath, toPath }),
  deletePath: (targetPath) => ipcRenderer.invoke("fs:delete", { targetPath }),
  createPath: (path, kind, tabId) => ipcRenderer.invoke("fs:create", { path, kind, tabId }),
  pastePath: (from, toDir, move, tabId) => ipcRenderer.invoke("fs:paste", { from, toDir, move, tabId }),
  revealPath: (path) => ipcRenderer.invoke("fs:reveal", path),
  renameTabPath: (tabId, fromPath, toPath) =>
    ipcRenderer.invoke("fs:rename-tab", { tabId, fromPath, toPath }),
  deleteTabPath: (tabId, targetPath) =>
    ipcRenderer.invoke("fs:delete-tab", { tabId, targetPath }),
  onTransferProgress: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: {
        transferId: string;
        percent: number;
        transferred: number;
        total: number;
        currentName?: string;
      }
    ) => cb(payload);
    ipcRenderer.on("fs:transfer-progress", listener);
    return () => ipcRenderer.removeListener("fs:transfer-progress", listener);
  },
  onWebZoom: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: { webContentsId: number; factor: number }
    ) => cb(payload);
    ipcRenderer.on("web:zoom", listener);
    return () => ipcRenderer.removeListener("web:zoom", listener);
  },
  onWebAiRequest: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      req: { reqId: string; type: string; payload: any }
    ) => cb(req);
    ipcRenderer.on("web:ai-request", listener);
    return () => ipcRenderer.removeListener("web:ai-request", listener);
  },
  webAiReply: (reqId, result) => {
    ipcRenderer.send("web:ai-reply", { reqId, result });
  },
  toggleDevTools: (webContentsId) => {
    ipcRenderer.send("app:toggle-devtools", webContentsId);
  },
  requestAttention: () => {
    ipcRenderer.send("app:request-attention");
  },
  onWebOpenTab: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: { webContentsId: number; url: string }
    ) => cb(payload);
    ipcRenderer.on("web:open-tab", listener);
    return () => ipcRenderer.removeListener("web:open-tab", listener);
  },

  getAppVersion: () => ipcRenderer.invoke("updater:get-version"),
  checkForUpdate: () => ipcRenderer.invoke("updater:check"),
  downloadUpdate: () => ipcRenderer.invoke("updater:download"),
  installUpdate: () => ipcRenderer.invoke("updater:install"),
  dismissUpdate: (version) => ipcRenderer.invoke("updater:dismiss", version),
  onUpdateAvailable: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: {
        version: string;
        currentVersion: string;
        releaseName?: string | null;
        releaseNotes?: string | null;
      }
    ) => cb(payload);
    ipcRenderer.on("updater:available", listener);
    return () => ipcRenderer.removeListener("updater:available", listener);
  },
  onUpdateProgress: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: {
        percent: number;
        bytesPerSecond: number;
        transferred: number;
        total: number;
      }
    ) => cb(payload);
    ipcRenderer.on("updater:progress", listener);
    return () => ipcRenderer.removeListener("updater:progress", listener);
  },
  onUpdateDownloaded: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: { version: string; currentVersion: string }
    ) => cb(payload);
    ipcRenderer.on("updater:downloaded", listener);
    return () => ipcRenderer.removeListener("updater:downloaded", listener);
  },
  onUpdateError: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: { message: string }
    ) => cb(payload);
    ipcRenderer.on("updater:error", listener);
    return () => ipcRenderer.removeListener("updater:error", listener);
  },

  listMeetings: () => ipcRenderer.invoke("meeting:list"),
  createMeeting: (title) => ipcRenderer.invoke("meeting:create", title),
  getMeeting: (id) => ipcRenderer.invoke("meeting:get", id),
  saveMeeting: (input) => ipcRenderer.invoke("meeting:save", input),
  saveMeetingAudio: (id, data) =>
    ipcRenderer.invoke("meeting:save-audio", { id, data }),
  deleteMeeting: (id) => ipcRenderer.invoke("meeting:delete", id),
  startMeetingRecording: (id, opts) =>
    ipcRenderer.invoke("meeting:rec-start", { id, ...opts }),
  pauseMeetingRecording: (id) => ipcRenderer.invoke("meeting:rec-pause", id),
  resumeMeetingRecording: (id) => ipcRenderer.invoke("meeting:rec-resume", id),
  stopMeetingRecording: (id) => ipcRenderer.invoke("meeting:rec-stop", id),
  getMeetingRecorderState: () => ipcRenderer.invoke("meeting:rec-state"),
  onMeetingRecorderEvent: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, ev: RecorderEvent) => cb(ev);
    ipcRenderer.on("meeting:rec-event", listener);
    return () => ipcRenderer.removeListener("meeting:rec-event", listener);
  },
  exportMeeting: (id) => ipcRenderer.invoke("meeting:export", id),
  summarizeMeeting: (id) => ipcRenderer.invoke("meeting:summarize", id),
  onJournalChanged: (cb) => {
    const listener = () => cb();
    ipcRenderer.on("journal:changed", listener);
    return () => ipcRenderer.removeListener("journal:changed", listener);
  },
  listJournalNotes: () => ipcRenderer.invoke("journal:list"),
  searchJournalNotes: (query) => ipcRenderer.invoke("journal:search", query),
  createJournalNote: (input) => ipcRenderer.invoke("journal:create", input),
  getJournalNote: (id) => ipcRenderer.invoke("journal:get", id),
  saveJournalNote: (input) => ipcRenderer.invoke("journal:save", input),
  deleteJournalNote: (id) => ipcRenderer.invoke("journal:delete", id),
  listJournalFolders: () => ipcRenderer.invoke("journal:folders-list"),
  createJournalFolder: (name) =>
    ipcRenderer.invoke("journal:folder-create", name),
  renameJournalFolder: (input) =>
    ipcRenderer.invoke("journal:folder-rename", input),
  deleteJournalFolder: (id) => ipcRenderer.invoke("journal:folder-delete", id),
  saveJournalAsset: (input) => ipcRenderer.invoke("journal:save-asset", input),
  listJournalBackupCandidates: () =>
    ipcRenderer.invoke("journal:backup-candidates"),
  listJournalBackups: () => ipcRenderer.invoke("journal:backup-list"),
  setJournalBackup: (input) => ipcRenderer.invoke("journal:backup-set", input),
  runJournalBackup: () => ipcRenderer.invoke("journal:backup-now"),
  restoreJournalBackup: (input) =>
    ipcRenderer.invoke("journal:backup-restore", input),
  deleteJournalBackup: (input) =>
    ipcRenderer.invoke("journal:backup-delete", input),
  summarizeJournal: (input) => ipcRenderer.invoke("journal:summarize", input),
  inbox: {
    state: () => ipcRenderer.invoke("inbox:state"),
    refresh: () => ipcRenderer.invoke("inbox:refresh"),
    reconnect: () => ipcRenderer.invoke("inbox:reconnect"),
    markRead: (id) => ipcRenderer.invoke("inbox:mark-read", id),
    markAllRead: () => ipcRenderer.invoke("inbox:mark-all-read"),
    deliver: (id, cardId, run, intoChat) => ipcRenderer.invoke("inbox:deliver", id, cardId, run, intoChat),
    sessions: () => ipcRenderer.invoke("inbox:sessions"),
    upload: (req) => ipcRenderer.invoke("inbox:upload", req),
    pickResult: (reqId, choice) => ipcRenderer.invoke("inbox:pick-result", reqId, choice),
    setPrefs: (p) => ipcRenderer.invoke("inbox:set-prefs", p),
    setServerConfig: (url, token, version) => ipcRenderer.invoke("inbox:config-set", url, token, version),
    clearServerConfig: () => ipcRenderer.invoke("inbox:config-clear"),
    ask: (channel, question) => ipcRenderer.invoke("inbox:ask", channel, question),
    qaRefresh: () => ipcRenderer.invoke("inbox:qa-refresh"),
    deliverText: (cardId, text, run) => ipcRenderer.invoke("inbox:deliver-text", cardId, text, run),
    onEvent: (cb) => {
      const handler = (_e: unknown, msg: { ev: string; data: unknown }) => cb(msg.ev, msg.data);
      ipcRenderer.on("inbox:event", handler);
      return () => ipcRenderer.off("inbox:event", handler);
    },
  },
  handoff: {
    draft: (sourceCardId) => ipcRenderer.invoke("handoff:draft", sourceCardId),
    save: (input) => ipcRenderer.invoke("handoff:save", input),
    deliver: (input) => ipcRenderer.invoke("handoff:deliver", input),
  },
  subagent: {
    parentContext: (cardId) =>
      ipcRenderer.invoke("subagent:parent-context", cardId),
    childSummary: (input) =>
      ipcRenderer.invoke("subagent:child-summary", input),
  },
  remote: {
    status: () => ipcRenderer.invoke("remote:status"),
    setEnabled: (enabled) => ipcRenderer.invoke("remote:set-enabled", enabled),
    setPush: (on) => ipcRenderer.invoke("remote:set-push", on),
    pair: () => ipcRenderer.invoke("remote:pair"),
    revoke: (deviceId) => ipcRenderer.invoke("remote:revoke", deviceId),
    cancelPair: () => ipcRenderer.invoke("remote:cancel-pair"),
    setLooks: (accessories) => ipcRenderer.invoke("remote:set-looks", accessories),
    setDeviceNotify: (deviceId, on) => ipcRenderer.invoke("remote:set-device-notify", deviceId, on),
    testNotify: (deviceId) => ipcRenderer.invoke("remote:test-notify", deviceId),
    onStatus: (cb) => {
      const handler = (_e: unknown, status: RemoteStatus) => cb(status);
      ipcRenderer.on("remote:status", handler);
      return () => ipcRenderer.off("remote:status", handler);
    },
  },
  permissions: {
    status: () => ipcRenderer.invoke("permissions:status"),
    request: (kind) => ipcRenderer.invoke("permissions:request", kind),
  },
  potomon: {
    state: () => ipcRenderer.invoke("potomon:state"),
    act: (name, ...args) => ipcRenderer.invoke("potomon:act", name, ...args),
    hiddenPc: () => ipcRenderer.invoke("potomon:hidden-pc"),
    sprite: (speciesID, shiny, back) => ipcRenderer.invoke("potomon:sprite", speciesID, shiny, back),
    speciesName: (speciesID) => ipcRenderer.invoke("potomon:species-name", speciesID),
    choose: (move) => ipcRenderer.send("potomon:choose", move),
    chat: (text) => ipcRenderer.send("potomon:chat", text),
    surrender: () => ipcRenderer.send("potomon:surrender"),
    leave: () => ipcRenderer.send("potomon:leave"),
    onEvent: (cb) => {
      const handler = (_e: unknown, msg: { ev: string; data: unknown }) => cb(msg.ev, msg.data);
      ipcRenderer.on("potomon:event", handler);
      return () => ipcRenderer.off("potomon:event", handler);
    },
  },
};

contextBridge.exposeInMainWorld("cursorTerm", api);
