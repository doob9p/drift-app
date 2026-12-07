export type TargetRef =
  | { kind: "local"; cwd: string }
  | { kind: "ssh"; sessionId: string; hostLabel: string; cwd: string };

export interface SavedSession {
  id: string;
  name: string;
  folder?: string;
  host: string;
  user: string;
  port?: number;
  identityFile?: string;
  /** Local identity path last installed to this host's authorized_keys (not verified remotely). */
  authorizedKeyIdentity?: string;
  proxyJump?: string;
  startDir?: string;
  sshConfigHost?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut?: boolean;
}

export type AppLocale = "ko" | "en";

/** Local terminal shell on Windows (ignored on macOS/Linux). */
export type LocalShellId = "powershell" | "cmd" | "gitbash";

/**
 * Fixed board canvas size presets (3:2).
 * Larger canvases use more GPU tile memory when zooming terminals.
 */
/** Fixed canvas presets, or "auto" (grows with the cards, capped at 3xl). */
export type BoardSizeId = "s" | "m" | "l" | "xl" | "2xl" | "3xl" | "auto";

export interface AppSettings {
  locale: AppLocale;
  /** Preferred Windows local shell. Default: powershell. */
  localShell: LocalShellId;
  /** Board canvas size preset. Default: m (2400×1600). */
  boardSize: BoardSizeId;
  /** Seasonal board snow / Christmas overlay. Default: false. */
  christmasTheme: boolean;
  /** Snowfall amount 0–1 (SnowDesk-style). Default: 0.55. */
  christmasSnowAmount: number;
  /** Snowfall speed 0–1. Default: 0.5. */
  christmasSnowSpeed: number;
  /** Higher-quality snow (more CPU). Default: false. */
  christmasSnowSmooth: boolean;
  /** Autumn falling leaves board overlay. Default: false. */
  autumnTheme: boolean;
  /** Leaf fall amount 0–1. Default: 0.55. */
  autumnLeafAmount: number;
  /** Leaf fall / tumble speed 0–1. Default: 0.5. */
  autumnLeafSpeed: number;
  /** Sakura falling petals board overlay. Default: false. */
  sakuraTheme: boolean;
  /** Petal fall amount 0–1. Default: 0.55. */
  sakuraPetalAmount: number;
  /** Petal fall / flutter speed 0–1. Default: 0.5. */
  sakuraPetalSpeed: number;
  /** Rain board overlay. Default: false. */
  rainTheme: boolean;
  /** Rain amount 0–1. Default: 0.55. */
  rainAmount: number;
  /** Rain speed 0–1. Default: 0.5. */
  rainSpeed: number;
  /** Fireflies board overlay. Default: false. */
  firefliesTheme: boolean;
  /** Firefly density 0–1. Default: 0.55. */
  firefliesAmount: number;
  /** Firefly drift speed 0–1. Default: 0.5. */
  firefliesSpeed: number;
  /** Optional journal folder backups (iCloud / Drive / custom). Default: false. */
  journalBackupEnabled: boolean;
  /** Absolute path to the Drift Backups directory. */
  journalBackupPath: string | null;
  /** ISO timestamp of the last successful journal backup. */
  journalBackupLastAt: string | null;
}

export interface TabState {
  id: string;
  title: string;
  target: TargetRef;
  backendId: string;
}
