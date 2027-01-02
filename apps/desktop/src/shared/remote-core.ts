/**
 * What the Mac and the phone page say to each other. Imported by both, so no
 * Node modules here.
 */

import type { ClaudePrompt } from "./claude-prompts-core";

/** An answer, a question or an error to look at. `id` is new for every one. */
export type RemoteAttention = { kind: "done" | "waiting" | "error"; id: number };

export type RemoteCard = {
  cardId: string;
  title: string;
  /** Folder name only: the phone does not need the full path. */
  folder: string;
  status: string;
  agent: string;
  /** The accessory its mascot wears on the Mac. */
  look?: string;
  /** The newest message, for the list. */
  last?: { text: string; at?: string };
  attention?: RemoteAttention;
};

export type RemoteState = { cards: RemoteCard[]; prompts: ClaudePrompt[]; runs?: RemoteRun[] };

export type RemoteStepStatus = "pending" | "running" | "waiting" | "ok" | "fail" | "skipped" | "stopped";

/** A Flow an agent card started, as its phone screen shows it. */
export type RemoteRun = {
  runId: string;
  cardId: string;
  name: string;
  status: "running" | "waiting" | "done" | "error" | "aborted";
  /** `ms`: how long it took, or has been going when this was sent. */
  steps: { id: string; label: string; status: RemoteStepStatus; exitCode?: number; ms?: number }[];
};

export const REMOTE_AGENTS = ["claude", "codex", "gemini"] as const;
export type RemoteAgent = (typeof REMOTE_AGENTS)[number];

export const isRemoteAgent = (v: unknown): v is RemoteAgent => REMOTE_AGENTS.includes(v as RemoteAgent);

/** Permission modes a phone may pick for a Claude card. Bypass is deliberately not one. */
export const REMOTE_MODES = ["default", "acceptEdits", "plan", "auto"] as const;
export type RemoteMode = (typeof REMOTE_MODES)[number];

export const isRemoteMode = (v: unknown): v is RemoteMode => REMOTE_MODES.includes(v as RemoteMode);

export type RemoteChange = { path: string; status: string; add: number; del: number };
export type RemoteChanges = { repo: false } | { repo: true; branch: string | null; files: RemoteChange[] };
export type RemoteDiff = { diff: string; truncated: boolean };
/** `path` is relative to the project. */
export type RemoteFile = { path: string; text: string };
export type RemoteUsageWindow = { agent: "claude" | "codex"; minutes: number; usedPercent: number; resetsAt?: number };
export type RemoteUsage = { windows: RemoteUsageWindow[]; alert: boolean };

/**
 * A folder a phone may start a session in. It sends back `id`, never a path.
 * `parent`: the enclosing folder's name, to tell two "app" folders apart.
 */
export type RemoteFolder = { id: string; name: string; parent: string; /** Last used, ms; 0 = unknown. */ at: number };

/** One folder under the Mac's home, for browsing. `path` is relative to home, "/"-separated, "" for home. */
export type RemoteListing = { path: string; dirs: string[] };

export type RemoteDocKind = "pdf" | "sheet" | "image" | "markdown" | "text";

/** A document card on the board. `name`: the file name, "" for a memo. */
export type RemoteDoc = { id: string; title: string; name: string; kind: RemoteDocKind };

export type RemoteScreen = { cols: number; rows: number; data: string };

/** The only keys a phone can press. Anything else goes through the text box. */
export const REMOTE_KEYS = {
  esc: "\x1b",
  enter: "\r",
  tab: "\t",
  shiftTab: "\x1b[Z",
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  ctrlC: "\x03",
} as const;

export type RemoteKey = keyof typeof REMOTE_KEYS;

export function isRemoteKey(v: unknown): v is RemoteKey {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(REMOTE_KEYS, v);
}

export const REMOTE_MAX_TEXT = 20_000;
export const REMOTE_MAX_IMAGES = 4;
/** Per photo, after the phone has shrunk it. */
export const REMOTE_MAX_IMAGE_BYTES = 3 * 1024 * 1024;

/** A message as one line for the list: markdown marks out, the words kept. */
export function plainPreview(text: string): string {
  return text
    .replace(/```[\w-]*/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+)/gm, "")
    .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/`([^`\n]*)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** A pairing code (the QR) works once, and only this long. */
export const PAIR_CODE_TTL_MS = 10 * 60_000;

/**
 * on: gets notifications. muted: allowed on the phone, switched off on the Mac.
 * none: the phone has not allowed them (or switched them off itself).
 */
export type RemoteNotify = "on" | "muted" | "none";

/**
 * iPhone and iPad only notify from the home-screen icon, which keeps its own
 * cookies. Pairing in Safari would use up the code and leave a second device
 * behind, so Safari only hands the link over.
 */
export function holdsPairing(userAgent: string, standalone: boolean, protocol: string): boolean {
  return protocol === "https:" && !standalone && /iPhone|iPad/.test(userAgent);
}

/**
 * Where this Mac is with Tailscale. missing: not installed. signed_out: installed,
 * not logged in. stopped: logged in but switched off, or the app is not open.
 */
export type TailscaleState = "missing" | "signed_out" | "stopped" | "running";

export type RemoteSetupStep = { id: "install" | "signin" | "phone"; state: "done" | "current" | "todo" };

/** The checklist shown until this Mac can be reached: the first unfinished step is current. */
export function remoteSetupSteps(tailscale: TailscaleState): RemoteSetupStep[] {
  const reached = tailscale === "missing" ? 0 : tailscale === "running" ? 2 : 1;
  return (["install", "signin", "phone"] as const).map((id, i) => ({
    id,
    state: i < reached ? "done" : i === reached ? "current" : "todo",
  }));
}

/** What the settings screen on the Mac shows. */
export type RemoteStatus = {
  enabled: boolean;
  /** null while switched off. */
  tailscale: TailscaleState | null;
  /** Listening address, e.g. http://100.64.0.2:47615; null while off or waiting for Tailscale. */
  url: string | null;
  /** Phone notifications, which need the https address. */
  push: boolean;
  /** no_https: remote access works, but over http and without notifications. */
  error: "no_tailscale" | "no_https" | "port_in_use" | "failed" | null;
  devices: { id: string; name: string; createdAt: number; lastSeen: number; connected: boolean; notify: RemoteNotify }[];
};
