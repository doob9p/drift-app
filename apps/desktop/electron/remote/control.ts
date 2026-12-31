/**
 * Remote access as main.ts sees it: the on/off switch, the server, the terminal
 * mirrors and keeping the Mac awake. Nothing runs while it is off.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ClaudePrompt, ClaudePromptAnswer } from "../../src/shared/claude-prompts-core";
import { isPromptAnswerKey } from "../../src/shared/claude-prompts-core";
import type { ChatSnapshot } from "../../src/shared/claude-chat-core";
import { REMOTE_KEYS, type RemoteStatus } from "../../src/shared/remote-core";
import { AWAITING_APPROVAL_ERROR, isAwaitingApproval, submitPrompt } from "../inbox/paste";
import { createRemoteAuth } from "./auth";
import { createRemoteDocs, type RemoteDocsDeps } from "./docs";
import { createRemoteServer } from "./server";
import { createTermMirror, type TermMirror } from "./mirror";
import { tailscaleAddress } from "./tailscale";

/** Fixed, so the home-screen icon on the phone keeps working. */
export const REMOTE_PORT = 47615;
/** Tailscale may come up after Drift does, or change address. */
const RECHECK_MS = 15_000;

export type RemoteSession = {
  cardId: string;
  tabId: string;
  title: string;
  cwd: string;
  sessionId: string;
  status: string;
  agent?: "codex" | "gemini";
};

export type RemoteControlDeps = {
  dataDir: () => string;
  staticDir: string;
  sessions: () => RemoteSession[];
  docs: RemoteDocsDeps;
  tabSize: (tabId: string) => { cols: number; rows: number };
  /** Makes the TUI redraw, to fill a mirror that started late. */
  redraw: (tabId: string) => void;
  write: (tabId: string, data: string) => boolean;
  chat: (session: RemoteSession, rev: string, pages: number) => Promise<ChatSnapshot | null>;
  prompts: {
    list: () => ClaudePrompt[];
    answer: (id: string, answer: ClaudePromptAnswer) => boolean;
    dismissCard: (cardId: string) => void;
  };
  /** Returns the release function. */
  keepAwake: () => () => void;
  onStatus: (status: RemoteStatus) => void;
  /** Tests bind to loopback; otherwise the Tailscale address is used. */
  address?: () => string | null;
  port?: number;
};

export function createRemoteControl(deps: RemoteControlDeps) {
  const settingsFile = () => path.join(deps.dataDir(), "remote.json");
  const auth = createRemoteAuth({ file: path.join(deps.dataDir(), "remote-devices.json") });
  const mirrors = new Map<string, TermMirror>();
  let enabled = false;
  let bound: string | null = null;
  let error: RemoteStatus["error"] = null;
  let release: (() => void) | null = null;
  let timer: NodeJS.Timeout | null = null;
  let publishTimer: NodeJS.Timeout | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const previews = new Map<string, { rev: string; last?: { text: string; at?: string } }>();

  const sessionOf = (cardId: string) => deps.sessions().find((s) => s.cardId === cardId);
  const sessionByTab = (tabId: string) => deps.sessions().find((s) => s.tabId === tabId);

  function mirrorFor(tabId: string): TermMirror {
    let mirror = mirrors.get(tabId);
    if (!mirror) {
      const { cols, rows } = deps.tabSize(tabId);
      mirrors.set(tabId, (mirror = createTermMirror(cols, rows)));
    }
    return mirror;
  }

  const server = createRemoteServer({
    auth,
    staticDir: deps.staticDir,
    docs: createRemoteDocs(deps.docs),
    cards: () =>
      deps.sessions().map((s) => ({
        cardId: s.cardId,
        title: s.title,
        folder: path.basename(s.cwd),
        status: s.status,
        agent: s.agent ?? "claude",
        last: previews.get(s.cardId)?.last,
      })),
    prompts: () => deps.prompts.list().filter((p) => sessionOf(p.cardId)),
    answer: (id, answer) =>
      deps.prompts.list().some((p) => p.id === id && sessionOf(p.cardId)) && deps.prompts.answer(id, answer),
    chat: async (cardId, rev, pages) => {
      const session = sessionOf(cardId);
      return session ? deps.chat(session, rev, pages) : null;
    },
    send: (cardId, text) => {
      const session = sessionOf(cardId);
      if (!session) return { error: "no_card" };
      // An Enter here would answer the permission prompt.
      if (isAwaitingApproval(session)) return { error: AWAITING_APPROVAL_ERROR };
      const sent = submitPrompt(session, text, {
        write: deps.write,
        latest: () => sessionOf(cardId),
      });
      return sent ? { ok: true } : { error: "gone" };
    },
    key: (cardId, key) => {
      const session = sessionOf(cardId);
      if (!session) return false;
      const data = REMOTE_KEYS[key];
      if (!deps.write(session.tabId, data)) return false;
      // Same as typing on the Mac: the buttons on the card are no longer needed.
      if (isPromptAnswerKey(data)) deps.prompts.dismissCard(cardId);
      return true;
    },
    screen: async (cardId) => {
      const session = sessionOf(cardId);
      return session ? mirrorFor(session.tabId).snapshot() : null;
    },
    onDevicesChanged: () => deps.onStatus(status()),
  });

  function status(): RemoteStatus {
    const connected = server.connected();
    return {
      enabled,
      url: server.url(),
      error,
      devices: auth.list().map((d) => ({ ...d, connected: connected.has(d.id) })),
    };
  }

  /** Reads the transcripts that moved since last time, for the list's last line. */
  async function refreshPreviews(): Promise<void> {
    await Promise.all(
      deps.sessions().map(async (s) => {
        const seen = previews.get(s.cardId);
        const chat = await deps.chat(s, seen?.rev ?? "", 1).catch(() => null);
        if (!chat) return;
        const item = [...chat.items].reverse().find((i) => i.kind === "user" || i.kind === "assistant");
        const last = item && "text" in item ? { text: item.text.replace(/\s+/g, " ").slice(0, 120), at: item.at } : undefined;
        previews.set(s.cardId, { rev: chat.rev, last });
      })
    );
  }

  function dropMirrors(): void {
    for (const m of mirrors.values()) m.dispose();
    mirrors.clear();
  }

  function stopServer(): void {
    server.stop();
    bound = null;
    release?.();
    release = null;
    dropMirrors();
  }

  /** Brings the server in line with the switch and the current address. */
  async function sync(): Promise<void> {
    const before = JSON.stringify([server.url(), error]);
    const address = enabled ? (deps.address ?? tailscaleAddress)() : null;
    if (address !== bound || !server.url()) {
      stopServer();
      error = null;
      if (enabled && !address) error = "no_tailscale";
      else if (address) {
        try {
          await server.start(address, deps.port ?? REMOTE_PORT);
          bound = address;
          release = deps.keepAwake();
          for (const s of deps.sessions()) {
            mirrorFor(s.tabId);
            deps.redraw(s.tabId);
          }
          await refreshPreviews();
        } catch (err) {
          error = (err as NodeJS.ErrnoException).code === "EADDRINUSE" ? "port_in_use" : "failed";
        }
      }
    }
    if (JSON.stringify([server.url(), error]) !== before) deps.onStatus(status());
  }

  function apply(): Promise<RemoteStatus> {
    const run = queue.then(sync).then(status);
    queue = run.catch(() => undefined);
    return run;
  }

  function watch(): void {
    if (timer) clearInterval(timer);
    timer = enabled ? setInterval(() => void apply(), RECHECK_MS) : null;
  }

  return {
    status,

    /** Restores the switch from the last run. */
    async init(): Promise<void> {
      try {
        enabled = (JSON.parse(readFileSync(settingsFile(), "utf8")) as { enabled?: unknown }).enabled === true;
      } catch {
        enabled = false;
      }
      watch();
      if (enabled) await apply();
    },

    setEnabled(next: boolean): Promise<RemoteStatus> {
      enabled = next;
      mkdirSync(deps.dataDir(), { recursive: true });
      writeFileSync(settingsFile(), JSON.stringify({ enabled }), { encoding: "utf8", mode: 0o600 });
      if (!enabled) auth.cancelCode();
      watch();
      return apply();
    },

    /** The link to put in the QR; the code is in the fragment so it is never sent to the server as a URL. */
    pairingUrl(): string | null {
      const url = server.url();
      return url ? `${url}/#code=${auth.newCode()}` : null;
    },

    revoke(id: string): RemoteStatus {
      if (auth.revoke(id)) server.kick(id);
      return status();
    },

    /** PTY output of any tab; only agent cards are mirrored or forwarded. */
    output(tabId: string, data: string): void {
      if (!server.url()) return;
      const session = sessionByTab(tabId);
      if (!session) return;
      mirrorFor(tabId).write(data);
      server.output(session.cardId, data);
    },

    resized(tabId: string, cols: number, rows: number): void {
      mirrors.get(tabId)?.resize(cols, rows);
      const session = sessionByTab(tabId);
      if (session) server.resized(session.cardId, cols, rows);
    },

    closed(tabId: string): void {
      mirrors.get(tabId)?.dispose();
      mirrors.delete(tabId);
      this.changed();
    },

    /** Cards, statuses or prompts changed. Coalesced: hooks arrive in bursts. */
    changed(): void {
      if (!server.url() || publishTimer) return;
      publishTimer = setTimeout(() => {
        publishTimer = null;
        void refreshPreviews().then(() => server.publishState());
      }, 100);
    },

    dispose(): void {
      if (timer) clearInterval(timer);
      if (publishTimer) clearTimeout(publishTimer);
      timer = publishTimer = null;
      stopServer();
    },
  };
}

export type RemoteControl = ReturnType<typeof createRemoteControl>;
