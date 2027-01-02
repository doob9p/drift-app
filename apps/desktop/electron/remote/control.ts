/**
 * Remote access as main.ts sees it: the on/off switch, the server, the terminal
 * mirrors and keeping the Mac awake. Nothing runs while it is off.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { ClaudePrompt, ClaudePromptAnswer } from "../../src/shared/claude-prompts-core";
import { isPromptAnswerKey } from "../../src/shared/claude-prompts-core";
import type { ChatSnapshot } from "../../src/shared/claude-chat-core";
import { REMOTE_KEYS, plainPreview, type RemoteAgent, type RemoteUsageWindow, type RemoteStatus, type RemoteRun, type TailscaleState } from "../../src/shared/remote-core";
import { AWAITING_APPROVAL_ERROR, bracketedPaste, isAwaitingApproval, submitPrompt } from "../inbox/paste";
import { createAlertTracker, type AlertKind } from "./alerts";
import { createAttentionTracker } from "./attention";
import { createRemoteAuth } from "./auth";
import { browseHome, resolveInHome } from "./browse";
import { tailscaleCert, type RemoteTls } from "./https";
import { createRemotePush, type PushSender } from "./push";
import { detectClaudePermissionMode } from "../../src/renderer/claude-mode-screen";
import { cycleToMode } from "./mode";
import { loopbackUrl } from "./preview-url";
import { reviewChanges, reviewDiff, reviewFile } from "./review";
import { createResetWatch } from "./usage";
import { createRemoteDocs, type RemoteDocsDeps } from "./docs";
import { createRemoteServer } from "./server";
import { createTermMirror, type TermMirror } from "./mirror";
import { tailscaleAddress, tailscaleState } from "./tailscale";

/** Fixed, so the home-screen icon on the phone keeps working. */
export const REMOTE_PORT = 47615;
/** Tailscale may come up after Drift does, or change address. */
const RECHECK_MS = 15_000;
/** Certificates are asked for again this often (renewal); a failed request waits this long. */
const CERT_RENEW_MS = 24 * 60 * 60_000;
const CERT_RETRY_MS = 10 * 60_000;
const TEST_TEXT: Record<"ko" | "en", string> = { ko: "테스트 알림이에요", en: "This is a test notification" };
const ALERT_TEXT: Record<"ko" | "en", Record<AlertKind, string>> = {
  ko: { waiting: "확인을 기다리고 있어요", done: "작업이 끝났어요", error: "오류가 났어요" },
  en: { waiting: "Waiting for you", done: "Finished", error: "Ran into an error" },
};

export type RemoteSession = {
  cardId: string;
  tabId: string;
  title: string;
  cwd: string;
  sessionId: string;
  status: string;
  agent?: "codex" | "gemini";
  /** The accessory the card's mascot wears. */
  look?: string;
};

export type RemoteControlDeps = {
  dataDir: () => string;
  staticDir: string;
  sessions: () => RemoteSession[];
  docs: RemoteDocsDeps;
  /** Project folders this Mac already knows: listed first on the phone. */
  folders: () => Promise<{ path: string; at: number }[]>;
  /** The top of what a phone may browse. Tests stand in for the home folder. */
  home?: () => string;
  /** Stops the agent's turn, as the Mac's own stop button does. */
  interrupt: (cardId: string) => void;
  /** Closes the card on the board, as its own close button does. false: it is still there. */
  close: (cardId: string) => Promise<boolean>;
  create: (cwd: string, agent: RemoteAgent) => Promise<{ cardId: string } | { error: string }>;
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
  /** Flows that agent cards started. */
  flows?: {
    runs: () => RemoteRun[];
    log: (cardId: string, runId: string, stepId: string) => string | null;
    stop: (cardId: string, runId: string) => boolean;
  };
  /** Returns the release function. */
  keepAwake: () => () => void;
  onStatus: (status: RemoteStatus) => void;
  /** Tests bind to loopback; otherwise the Tailscale address is used. */
  address?: () => string | null;
  /** Tests stand in for asking the Tailscale CLI why there is no address. */
  tailscale?: () => Promise<TailscaleState>;
  locale?: () => string;
  usage?: () => Promise<RemoteUsageWindow[]>;
  /** A picture of a local page; null when it did not load. */
  capture?: (url: string) => Promise<Buffer | null>;
  /** Nobody is at the Mac. Phone notifications go out only then. */
  away?: () => boolean;
  /** Tests stand in for Tailscale's certificate and the push services. */
  tls?: () => Promise<RemoteTls>;
  sendPush?: PushSender;
  port?: number;
};

export function createRemoteControl(deps: RemoteControlDeps) {
  const settingsFile = () => path.join(deps.dataDir(), "remote.json");
  const auth = createRemoteAuth({ file: path.join(deps.dataDir(), "remote-devices.json") });
  const mirrors = new Map<string, TermMirror>();
  let enabled = false;
  let pushOn = false;
  /** Say when a used-up limit resets. */
  let usageAlert = false;
  let capturing = false;
  const resets = createResetWatch();
  /** Whether the running server is https. */
  let secure = false;
  let certAt = 0;
  let certFailedAt = 0;
  const alerts = createAlertTracker();
  const attention = createAttentionTracker();
  const push = createRemotePush({ file: () => path.join(deps.dataDir(), "remote-push.json"), send: deps.sendPush });
  const getTls = deps.tls ?? (() => tailscaleCert(path.join(deps.dataDir(), "remote-tls")));
  let bound: string | null = null;
  let error: RemoteStatus["error"] = null;
  let tailscale: TailscaleState | null = null;
  let release: (() => void) | null = null;
  let timer: NodeJS.Timeout | null = null;
  let publishTimer: NodeJS.Timeout | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const previews = new Map<string, { rev: string; last?: { text: string; at?: string } }>();

  const sessionOf = (cardId: string) => deps.sessions().find((s) => s.cardId === cardId);
  const sessionByTab = (tabId: string) => deps.sessions().find((s) => s.tabId === tabId);

  const folderId = (cwd: string) => createHash("sha256").update(cwd).digest("hex").slice(0, 16);
  const home = deps.home ?? homedir;
  let creating = false;
  async function createIn(cwdOf: () => Promise<string | undefined>, agent: RemoteAgent) {
    // One at a time: a repeated tap must not open a pile of cards.
    if (creating) return { error: "busy" };
    creating = true;
    try {
      const cwd = await cwdOf();
      return cwd ? await deps.create(cwd, agent) : { error: "no_folder" };
    } finally {
      creating = false;
    }
  }
  /** Cards a photo message is still being typed into. */
  const typing = new Set<string>();
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const quote = (file: string) => `'${file.replace(/'/g, process.platform === "win32" ? "''" : `'\\''`)}'`;

  /** Pictures go in as pasted paths, which is what the CLIs attach (same as the Mac's chat box). */
  async function sendWithImages(cardId: string, tabId: string, text: string, images: Buffer[]) {
    const folder = path.join(deps.dataDir(), "remote-uploads");
    mkdirSync(folder, { recursive: true });
    for (const image of images) {
      const file = path.join(folder, `${randomUUID()}.jpg`);
      writeFileSync(file, image, { mode: 0o600 });
      if (!deps.write(tabId, bracketedPaste(quote(file)))) return { error: "gone" };
      await wait(250);
      deps.write(tabId, " ");
    }
    if (text) deps.write(tabId, bracketedPaste(text, "\n"));
    // Enter in the same write would be read as part of the paste.
    await wait(500);
    const now = sessionOf(cardId);
    if (!now) return { error: "gone" };
    if (isAwaitingApproval(now)) return { error: AWAITING_APPROVAL_ERROR };
    return deps.write(now.tabId, "\r") ? { ok: true as const } : { error: "gone" };
  }

  function mirrorFor(tabId: string): TermMirror {
    let mirror = mirrors.get(tabId);
    if (!mirror) {
      const { cols, rows } = deps.tabSize(tabId);
      mirrors.set(tabId, (mirror = createTermMirror(cols, rows)));
    }
    return mirror;
  }

  /** Only Claude has these modes. */
  const claudeSession = (cardId: string) => {
    const session = sessionOf(cardId);
    return session && !session.agent ? session : undefined;
  };
  const screenMode = async (tabId: string) => detectClaudePermissionMode(await mirrorFor(tabId).text());

  const server = createRemoteServer({
    auth,
    staticDir: deps.staticDir,
    docs: createRemoteDocs(deps.docs),
    folders: async () =>
      (await deps.folders())
        .sort((a, b) => b.at - a.at)
        .map((f) => ({
          id: folderId(f.path),
          name: path.basename(f.path) || f.path,
          parent: path.basename(path.dirname(f.path)),
          at: f.at,
        })),
    create: (id, agent) =>
      createIn(async () => (await deps.folders()).find((f) => folderId(f.path) === id)?.path, agent),
    browse: (rel) => browseHome(home(), rel),
    createAt: (rel, agent) => createIn(async () => (await resolveInHome(home(), rel))?.dir, agent),
    cards: () =>
      deps.sessions().map((s) => ({
        cardId: s.cardId,
        title: s.title,
        folder: path.basename(s.cwd),
        status: s.status,
        agent: s.agent ?? "claude",
        look: s.look,
        last: previews.get(s.cardId)?.last,
        attention: attention.of(s.cardId),
      })),
    prompts: () => deps.prompts.list().filter((p) => sessionOf(p.cardId)),
    answer: (id, answer) =>
      deps.prompts.list().some((p) => p.id === id && sessionOf(p.cardId)) && deps.prompts.answer(id, answer),
    chat: async (cardId, rev, pages) => {
      const session = sessionOf(cardId);
      return session ? deps.chat(session, rev, pages) : null;
    },
    runs: () => (deps.flows?.runs() ?? []).filter((r) => sessionOf(r.cardId)),
    runLog: (cardId, runId, stepId) => deps.flows?.log(cardId, runId, stepId) ?? null,
    stopRun: (cardId, runId) => deps.flows?.stop(cardId, runId) ?? false,
    stop: (cardId) => {
      const session = sessionOf(cardId);
      // Esc on a permission prompt would reject it.
      if (!session || isAwaitingApproval(session)) return false;
      deps.interrupt(cardId);
      return true;
    },
    close: (cardId) => deps.close(cardId),
    send: async (cardId, text, images) => {
      const session = sessionOf(cardId);
      if (!session) return { error: "no_card" };
      // An Enter here would answer the permission prompt.
      if (isAwaitingApproval(session)) return { error: AWAITING_APPROVAL_ERROR };
      if (typing.has(cardId)) return { error: "busy" };
      if (images.length) {
        typing.add(cardId);
        try {
          return await sendWithImages(cardId, session.tabId, text, images);
        } finally {
          typing.delete(cardId);
        }
      }
      const sent = submitPrompt(session, text, {
        write: deps.write,
        latest: () => sessionOf(cardId),
      });
      return sent ? { ok: true } : { error: "gone" };
    },
    changes: async (cardId) => {
      const session = sessionOf(cardId);
      return session ? reviewChanges(session.cwd) : null;
    },
    diff: async (cardId, file) => {
      const session = sessionOf(cardId);
      return session ? reviewDiff(session.cwd, file) : { error: "no_card" };
    },
    file: async (cardId, ref) => {
      const session = sessionOf(cardId);
      return session ? reviewFile(session.cwd, ref) : { error: "no_card" };
    },
    preview: async (input) => {
      const url = loopbackUrl(input);
      if (!url || !deps.capture) return { error: "bad_url" };
      // Each picture is a whole hidden window: one at a time.
      if (capturing) return { error: "busy" };
      capturing = true;
      try {
        const image = await deps.capture(url);
        return image ? { image: image.toString("base64") } : { error: "no_page" };
      } finally {
        capturing = false;
      }
    },
    usage: async () => ({ windows: (await deps.usage?.()) ?? [], alert: usageAlert }),
    setUsageAlert: (on) => {
      usageAlert = on;
      save();
    },
    mode: async (cardId) => {
      const session = claudeSession(cardId);
      const mode = session ? await screenMode(session.tabId) : null;
      return mode === "other" ? null : mode;
    },
    setMode: async (cardId, mode) => {
      const session = claudeSession(cardId);
      if (!session) return { error: "no_card" };
      // Shift+Tab on a permission prompt would answer it.
      if (isAwaitingApproval(session)) return { error: AWAITING_APPROVAL_ERROR };
      // A message being typed and these keys must not interleave.
      if (typing.has(cardId)) return { error: "busy" };
      typing.add(cardId);
      try {
        const now = await cycleToMode(mode, {
          read: () => screenMode(session.tabId),
          press: () => {
            const latest = claudeSession(cardId);
            return !!latest && !isAwaitingApproval(latest) && deps.write(latest.tabId, REMOTE_KEYS.shiftTab);
          },
        });
        return now === mode ? { mode } : { error: "unchanged" };
      } finally {
        typing.delete(cardId);
      }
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
    push,
  });

  function status(): RemoteStatus {
    const connected = server.connected();
    return {
      enabled,
      tailscale,
      url: server.url(),
      push: pushOn,
      error,
      devices: auth.list().map((d) => ({ ...d, connected: connected.has(d.id), notify: push.state(d.id) })),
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
        const last = item && "text" in item ? { text: plainPreview(item.text).slice(0, 120), at: item.at } : undefined;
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
    secure = false;
    release?.();
    release = null;
    dropMirrors();
  }

  /** Brings the server in line with the switch and the current address. */
  async function sync(): Promise<void> {
    const before = JSON.stringify([server.url(), error, tailscale]);
    const address = enabled ? (deps.address ?? tailscaleAddress)() : null;
    tailscale = !enabled ? null : address ? "running" : await (deps.tailscale ?? (() => tailscaleState(null)))();
    const wantsTls = pushOn && !!address && Date.now() - certFailedAt >= CERT_RETRY_MS;
    let tls: RemoteTls | null = null;
    if (wantsTls && (!secure || address !== bound || Date.now() - certAt >= CERT_RENEW_MS)) {
      try {
        tls = await getTls();
        certAt = Date.now();
      } catch (err) {
        certFailedAt = certAt = Date.now();
        console.warn("[remote] no certificate", (err as Error).message);
      }
    }
    if (tls && secure && address === bound) server.renew(tls);
    const changeScheme = (!!tls && !secure) || (!pushOn && secure);
    if (address !== bound || !server.url() || changeScheme) {
      stopServer();
      error = null;
      if (enabled && !address) error = "no_tailscale";
      else if (address) {
        try {
          await server.start(address, deps.port ?? REMOTE_PORT, tls);
          secure = !!tls;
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
    if (server.url()) error = pushOn && !secure ? "no_https" : null;
    if (JSON.stringify([server.url(), error, tailscale]) !== before) deps.onStatus(status());
  }

  function apply(): Promise<RemoteStatus> {
    const run = queue.then(sync).then(status);
    queue = run.catch(() => undefined);
    return run;
  }

  function watch(): void {
    if (timer) clearInterval(timer);
    timer = enabled
      ? setInterval(() => {
          // Leaving the Mac changes no card, so a held wait is looked at again here.
          watchAlerts();
          void watchUsage();
          void apply();
        }, RECHECK_MS)
      : null;
  }

  function watchAlerts(): void {
    const asking = new Set(deps.prompts.list().map((p) => p.cardId));
    const sessions = deps.sessions();
    const cards = sessions.map((s) => ({ cardId: s.cardId, status: s.status, asking: asking.has(s.cardId) }));
    attention.feed(cards, Date.now());
    const found = alerts(cards, { away: deps.away?.() ?? true, now: Date.now() });
    const url = server.url();
    if (!url || !secure) return;
    const text = ALERT_TEXT[deps.locale?.() === "ko" ? "ko" : "en"];
    for (const a of found) {
      // Title and state only: a lock screen is no place for commands or answers.
      const title = sessions.find((s) => s.cardId === a.cardId)?.title ?? "Drift";
      void push.notify({ title, body: text[a.kind], cardId: a.cardId }, url, server.connected());
    }
  }

  async function watchUsage(): Promise<void> {
    if (!usageAlert || !deps.usage) return;
    const done = resets(await deps.usage());
    const url = server.url();
    if (!url || !secure) return;
    const text = deps.locale?.() === "ko" ? "사용량 한도가 풀렸어요" : "The usage limit has reset";
    for (const agent of done) {
      void push.notify({ title: agent === "codex" ? "Codex" : "Claude", body: text, cardId: "" }, url, server.connected());
    }
  }

  function save(): void {
    mkdirSync(deps.dataDir(), { recursive: true });
    writeFileSync(settingsFile(), JSON.stringify({ enabled, push: pushOn, usageAlert }), { encoding: "utf8", mode: 0o600 });
  }

  return {
    status,

    /** Restores the switch from the last run. */
    async init(): Promise<void> {
      try {
        const saved = JSON.parse(readFileSync(settingsFile(), "utf8")) as { enabled?: unknown; push?: unknown; usageAlert?: unknown };
        enabled = saved.enabled === true;
        pushOn = saved.push === true;
        usageAlert = saved.usageAlert === true;
      } catch {
        enabled = false;
      }
      watch();
      if (enabled) await apply();
    },

    setEnabled(next: boolean): Promise<RemoteStatus> {
      enabled = next;
      save();
      if (!enabled) auth.cancelCode();
      watch();
      return apply();
    },

    setPush(next: boolean): Promise<RemoteStatus> {
      pushOn = next;
      certFailedAt = 0;
      save();
      return apply();
    },

    /** The link to put in the QR; the code is in the fragment so it is never sent to the server as a URL. */
    pairingUrl(): string | null {
      const url = server.url();
      return url ? `${url}/#code=${auth.newCode()}` : null;
    },

    /** The QR was closed: the unused code stops working. */
    cancelPairing(): void {
      auth.cancelCode();
    },

    setDeviceNotify(id: string, on: boolean): RemoteStatus {
      if (auth.list().some((d) => d.id === id)) push.setMuted(id, !on);
      return status();
    },

    /** false: nothing to send to (no https, or the phone has not allowed them). */
    async testNotify(id: string): Promise<boolean> {
      const url = server.url();
      if (!url || !secure || !auth.list().some((d) => d.id === id)) return false;
      const text = TEST_TEXT[deps.locale?.() === "ko" ? "ko" : "en"];
      return push.send(id, { title: "Drift", body: text, cardId: "" }, url);
    },

    revoke(id: string): RemoteStatus {
      if (auth.revoke(id)) {
        push.forget(id);
        server.kick(id);
      }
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
      // Not coalesced: a status that comes and goes within 100ms still counts.
      watchAlerts();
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
