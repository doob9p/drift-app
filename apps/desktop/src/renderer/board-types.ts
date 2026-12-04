export type BoardCardBase = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
};

export type TerminalCard = BoardCardBase & {
  kind: "terminal";
  tabId: string;
  minimized: boolean;
  title: string;
  /** Last known local cwd — reopen shell here after quit. */
  cwd?: string;
  /** When set, this card was an SSH tab; reopen that session after quit. */
  sshSessionId?: string;
};

/** Claude Code agent pane (PTY + session resume), distinct from plain terminals. */
export type ClaudeAgentStatus =
  | "idle"
  | "running"
  | "waiting"
  | "done"
  | "error";

/**
 * Claude Code permission modes (Shift+Tab cycle).
 * `default` is labeled Manual in the CLI status bar.
 */
export type ClaudePermissionMode =
  | "default"
  | "acceptEdits"
  | "plan"
  | "auto";

/** Claude Code `/effort` levels. */
export type ClaudeEffortLevel =
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"
  | "auto";

/** Plan rate limits from Claude Code statusline (Pro/Max). */
export type ClaudeRateWindow = {
  /** 0–100 used. */
  usedPercent: number;
  /** Unix epoch seconds when this window resets. */
  resetsAt?: number;
};

export type ClaudeUsageSnapshot = {
  fiveHour?: ClaudeRateWindow;
  sevenDay?: ClaudeRateWindow;
  /** Context window fill for the current session (0–100). */
  contextPercent?: number | null;
  /** Session cost so far (statusline `cost.total_cost_usd`). */
  costUsd?: number;
  contextTokens?: number;
  contextSize?: number;
  linesAdded?: number;
  linesRemoved?: number;
  durationMs?: number;
  apiDurationMs?: number;
  /** From statusline `model.id` / `model.display_name`. */
  modelId?: string;
  modelLabel?: string;
  /** From statusline `effort.level`. */
  effortLevel?: ClaudeEffortLevel | string;
  updatedAt: number;
};

export type ClaudeCard = BoardCardBase & {
  kind: "claude";
  tabId: string;
  title: string;
  cwd: string;
  /** Claude Code session UUID for --resume / --session-id. */
  sessionId: string;
  agentStatus?: ClaudeAgentStatus;
  usage?: ClaudeUsageSnapshot;
  /**
   * Optimistic permission mode for the chrome control.
   * Claude Code does not expose live mode on the statusline yet.
   */
  permissionMode?: ClaudePermissionMode;
  /** Optimistic effort until the next statusline tick. */
  effortLevel?: ClaudeEffortLevel;
  minimized?: boolean;
};

export type PromptRunStatus =
  | "idle"
  | "running"
  | "waiting"
  | "done"
  | "error";

/** Chat turns stored with the prompt card so restart restores the thread. */
export type PersistedChatMessage =
  | {
      role: "user";
      text: string;
      refs?: { name: string; kind: "file" | "dir" }[];
      attachments?: { name: string; kind: "image" | "text" | "binary" }[];
    }
  | {
      role: "assistant";
      text: string;
      tokens?: number;
      modelId?: string;
      cost?: string;
      ts?: number;
    }
  | { role: "system"; text: string }
  | { role: "error"; text: string }
  | { role: "plan"; steps: string[] };

export type PromptCard = BoardCardBase & {
  kind: "prompt";
  tabId: string;
  title?: string;
  /** Parent prompt card id when this card is a subagent. */
  parentId?: string;
  runStatus?: PromptRunStatus;
  /** Cursor SDK agent for multi-turn resume across app restarts. */
  agentId?: string;
  agentStoreCwd?: string;
  /** Visible chat thread for this card. Cleared when the card is closed. */
  messages?: PersistedChatMessage[];
};

export type FlowCardRunStatus =
  | "idle"
  | "running"
  | "waiting"
  | "done"
  | "error";

export type FlowCardStepState = {
  stepId: string;
  label: string;
  kind: string;
  status: "pending" | "running" | "waiting" | "ok" | "fail" | "skipped";
  /** Shell command (local / ssh). */
  command?: string;
  cwd?: string;
  sessionId?: string;
  paths?: string[];
  remoteDir?: string;
  exitCode?: number | null;
  output?: string;
  error?: string;
};

/** Board card that runs a saved deploy/build flow. */
export type FlowCard = BoardCardBase & {
  kind: "flow";
  flowId: string;
  title: string;
  runStatus?: FlowCardRunStatus;
  runId?: string;
  steps?: FlowCardStepState[];
};

/** Detached step inspector linked to a flow card (n8n-style detail pane). */
export type FlowInspectCard = BoardCardBase & {
  kind: "flowInspect";
  flowCardId: string;
  stepId: string;
  title: string;
};

/**
 * Sticky board card for a pinned local file (often Claude-written md/diff).
 * Content is loaded live — not persisted in the board snapshot.
 */
export type ArtifactCard = BoardCardBase & {
  kind: "artifact";
  path: string;
  title: string;
  /** Claude/terminal card that pinned this, for soft link + placement. */
  sourceCardId?: string;
  sourceTabId?: string;
  minimized?: boolean;
};

/**
 * Editable markdown journal memo on the board.
 * Body is stored in the journal file store — board snapshot keeps noteId only.
 */
export type JournalCard = BoardCardBase & {
  kind: "journal";
  noteId: string;
  title: string;
  /** Local YYYY-MM-DD */
  date: string;
  noteKind?: "memo" | "summary";
  minimized?: boolean;
};

/**
 * Live web page card (Electron <webview>). Opened from terminal/Claude links
 * and memo links. Only the URL is persisted; the page reloads on restore.
 */
export type WebCard = BoardCardBase & {
  kind: "web";
  url: string;
  title: string;
  minimized?: boolean;
  /** Terminal/Claude card the URL was opened from (draws a soft link). */
  sourceCardId?: string;
  /** Page zoom factor (1 = 100%); omitted when 100%. */
  zoom?: number;
  /** Claude may drive this page (MCP web_* tools). Reset to off on restore. */
  aiAllowed?: boolean;
};

export type BoardCard =
  | TerminalCard
  | ClaudeCard
  | PromptCard
  | FlowCard
  | FlowInspectCard
  | ArtifactCard
  | JournalCard
  | WebCard;

export type BoardCamera = {
  x: number;
  y: number;
  zoom: number;
};

export type BoardPersistedState = {
  cards: BoardCard[];
  camera?: BoardCamera;
};

export type BoardFocus = {
  kind:
    | "terminal"
    | "claude"
    | "prompt"
    | "flow"
    | "flowInspect"
    | "artifact"
    | "journal"
    | "web";
  cardId: string;
  tabId?: string;
} | null;
