/**
 * What the Mac and the phone page say to each other. Imported by both, so no
 * Node modules here.
 */

import type { ClaudePrompt } from "./claude-prompts-core";

export type RemoteCard = {
  cardId: string;
  title: string;
  /** Folder name only: the phone does not need the full path. */
  folder: string;
  status: string;
  agent: string;
  /** The newest message, for the list. */
  last?: { text: string; at?: string };
};

export type RemoteState = { cards: RemoteCard[]; prompts: ClaudePrompt[] };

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

/** What the settings screen on the Mac shows. */
export type RemoteStatus = {
  enabled: boolean;
  /** Listening address, e.g. http://100.64.0.2:47615; null while off or waiting for Tailscale. */
  url: string | null;
  error: "no_tailscale" | "port_in_use" | "failed" | null;
  devices: { id: string; name: string; createdAt: number; lastSeen: number; connected: boolean }[];
};
