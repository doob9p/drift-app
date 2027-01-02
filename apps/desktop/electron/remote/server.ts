/**
 * The HTTP server a paired phone talks to. Everything it can do is a route in
 * this file; there is no generic IPC passthrough. Server → phone is SSE, phone
 * → server is POST.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createTlsServer, type Server as TlsServer } from "node:https";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream";
import type { ClaudePrompt, ClaudePromptAnswer } from "../../src/shared/claude-prompts-core";
import type { ChatSnapshot } from "../../src/shared/claude-chat-core";
import {
  REMOTE_MAX_IMAGE_BYTES,
  REMOTE_MAX_IMAGES,
  REMOTE_MAX_TEXT,
  isRemoteAgent,
  isRemoteMode,
  isRemoteKey,
  type RemoteAgent,
  type RemoteCard,
  type RemoteFolder,
  type RemoteKey,
  type RemoteMode,
  type RemoteChanges,
  type RemoteDiff,
  type RemoteFile,
  type RemoteUsage,
  type RemoteListing,
  type RemoteScreen,
  type RemoteRun
} from "../../src/shared/remote-core";
import type { RemoteAuth } from "./auth";
import type { RemoteDocs } from "./docs";
import type { RemoteTls } from "./https";

const COOKIE = "drift_remote";
const MAX_BODY = 128 * 1024;
/** /api/send may carry photos (base64, a third larger than the bytes). */
const MAX_SEND_BODY = MAX_BODY + Math.ceil((REMOTE_MAX_IMAGES * REMOTE_MAX_IMAGE_BYTES * 4) / 3);
const PING_MS = 20_000;
/** A phone that stopped reading is dropped rather than buffered without end. */
const MAX_BACKLOG = 4 * 1024 * 1024;

const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; " +
  "connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  // pdf.js: its worker, CMaps and standard fonts.
  ".mjs": "text/javascript; charset=utf-8",
  ".bcmap": "application/octet-stream",
  ".pfb": "application/octet-stream",
  ".ttf": "font/ttf",
  ".webmanifest": "application/manifest+json",
};

export type RemoteServerDeps = {
  auth: RemoteAuth;
  /** Built phone page (dist/remote). */
  staticDir: string;
  docs: RemoteDocs;
  folders: () => Promise<RemoteFolder[]>;
  create: (folderId: string, agent: RemoteAgent) => Promise<{ cardId: string } | { error: string }>;
  /** Folders under home; null: not one a phone may see. */
  browse: (path: string) => Promise<RemoteListing | null>;
  createAt: (path: string, agent: RemoteAgent) => Promise<{ cardId: string } | { error: string }>;
  /** Agent cards only. Every card id a phone sends is checked against this. */
  cards: () => RemoteCard[];
  prompts: () => ClaudePrompt[];
  answer: (id: string, answer: ClaudePromptAnswer) => boolean;
  /** null: unchanged since `rev`, or nothing to read yet. */
  chat: (cardId: string, rev: string, pages: number) => Promise<ChatSnapshot | null>;
  send: (cardId: string, text: string, images: Buffer[]) => Promise<{ ok: true } | { error: string }>;
  stop: (cardId: string) => boolean;
  close: (cardId: string) => Promise<boolean>;
  runs: () => RemoteRun[];
  /** null: not a run of this card. */
  runLog: (cardId: string, runId: string, stepId: string) => string | null;
  stopRun: (cardId: string, runId: string) => boolean;
  key: (cardId: string, key: RemoteKey) => boolean;
  /** null: not a Claude card, or the footer can't be read. */
  mode: (cardId: string) => Promise<RemoteMode | null>;
  setMode: (cardId: string, mode: RemoteMode) => Promise<{ mode: RemoteMode } | { error: string }>;
  changes: (cardId: string) => Promise<RemoteChanges | null>;
  diff: (cardId: string, file: string) => Promise<RemoteDiff | { error: string }>;
  file: (cardId: string, ref: string) => Promise<RemoteFile | { error: string }>;
  /** A picture of a page this Mac serves to itself, as base64 JPEG. */
  preview: (url: string) => Promise<{ image: string } | { error: string }>;
  usage: () => Promise<RemoteUsage>;
  setUsageAlert: (on: boolean) => void;
  screen: (cardId: string) => Promise<RemoteScreen | null>;
  onDevicesChanged: () => void;
  push: {
    publicKey: () => string;
    subscribe: (deviceId: string, subscription: unknown) => boolean;
    remove: (deviceId: string) => void;
    setMuted: (deviceId: string, muted: boolean) => void;
  };
};

type Client = {
  deviceId: string;
  res: ServerResponse;
  /** Card whose terminal this stream shows. */
  term: string | null;
  /** Output held back while the screen snapshot is being taken. */
  held: string[] | null;
};

/** The photos of a message; null if any of them is not a JPEG of a sane size. */
function jpegs(value: unknown): Buffer[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > REMOTE_MAX_IMAGES) return null;
  const out = value.map((v) => Buffer.from(typeof v === "string" ? v : "", "base64"));
  const ok = out.every((b) => b.length <= REMOTE_MAX_IMAGE_BYTES && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff);
  return ok ? out : null;
}

export function createRemoteServer(deps: RemoteServerDeps) {
  let server: Server | null = null;
  let secure = false;
  let origin = "";
  let host = "";
  let ping: NodeJS.Timeout | null = null;
  const clients = new Set<Client>();

  function emit(client: Client, event: string, data: unknown): void {
    if (client.res.destroyed) return;
    client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    if (client.res.writableLength > MAX_BACKLOG) client.res.destroy();
  }

  function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    });
    res.end(JSON.stringify(body));
  }

  /** One `bytes=a-b` range is honoured; anything else gets the whole file. */
  function sendFile(req: IncomingMessage, res: ServerResponse, file: string, size: number, headers: Record<string, string>): void {
    const asked = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    const start = asked ? Number(asked[1]) : 0;
    const end = asked?.[2] ? Math.min(Number(asked[2]), size - 1) : size - 1;
    if (asked && start > end) {
      res.writeHead(416, { ...headers, "Content-Range": `bytes */${size}` }).end();
      return;
    }
    res.writeHead(asked ? 206 : 200, {
      ...headers,
      "Accept-Ranges": "bytes",
      "Content-Length": String(size ? end - start + 1 : 0),
      ...(asked ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
    });
    if (!size) res.end();
    // A phone that drops the transfer ends the stream; there is nothing to report.
    else pipeline(createReadStream(file, { start, end }), res, () => {});
  }

  function tokenOf(req: IncomingMessage): string {
    for (const part of (req.headers.cookie ?? "").split(";")) {
      const at = part.indexOf("=");
      if (at > 0 && part.slice(0, at).trim() === COOKIE) return part.slice(at + 1).trim();
    }
    return "";
  }

  function readBody(req: IncomingMessage, max = MAX_BODY): Promise<Record<string, unknown> | null> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > max) {
          resolve(null);
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as unknown;
          resolve(v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
        } catch {
          resolve(null);
        }
      });
      req.on("error", () => resolve(null));
    });
  }

  async function serveStatic(res: ServerResponse, pathname: string): Promise<void> {
    const name = pathname === "/" ? "index.html" : pathname.slice(1);
    const root = path.resolve(deps.staticDir);
    const file = path.resolve(root, name);
    const type = MIME[path.extname(file)];
    if (!type || !file.startsWith(root + path.sep)) {
      json(res, 404, { error: "not_found" });
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, {
        "Content-Type": type,
        "Content-Security-Policy": CSP,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": name.startsWith("assets/") ? "max-age=31536000, immutable" : "no-store",
      });
      res.end(body);
    } catch {
      json(res, 404, { error: "not_found" });
    }
  }

  const hasCard = (cardId: unknown): cardId is string =>
    typeof cardId === "string" && deps.cards().some((c) => c.cardId === cardId);

  async function openStream(req: IncomingMessage, res: ServerResponse, deviceId: string, term: string | null): Promise<void> {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    const client: Client = { deviceId, res, term, held: term ? [] : null };
    clients.add(client);
    req.socket.setNoDelay(true);
    res.on("close", () => {
      clients.delete(client);
      deps.onDevicesChanged();
    });
    deps.onDevicesChanged();
    emit(client, "state", { cards: deps.cards(), prompts: deps.prompts(), runs: deps.runs() });
    if (!term) return;
    // Output arriving from here on is not in the snapshot: hold it until the screen is sent.
    const screen = await deps.screen(term);
    const held = client.held ?? [];
    client.held = null;
    if (screen) emit(client, "screen", screen);
    for (const data of held) emit(client, "out", data);
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Only the address in the QR: blocks DNS rebinding.
    if (req.headers.host !== host) {
      json(res, 403, { error: "forbidden" });
      return;
    }
    const url = new URL(req.url || "/", origin);
    const post = req.method === "POST";
    if (!post && req.method !== "GET") {
      json(res, 405, { error: "method" });
      return;
    }
    if (post && req.headers.origin !== origin) {
      json(res, 403, { error: "forbidden" });
      return;
    }
    if (!url.pathname.startsWith("/api/")) {
      if (post) json(res, 404, { error: "not_found" });
      else await serveStatic(res, url.pathname);
      return;
    }

    if (post && url.pathname === "/api/pair") {
      const body = await readBody(req);
      const paired = body && deps.auth.pair(body.code, body.name);
      if (!paired) {
        json(res, 401, { error: "bad_code" });
        return;
      }
      deps.onDevicesChanged();
      json(res, 200, { ok: true }, {
        "Set-Cookie": `${COOKIE}=${paired.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure ? "; Secure" : ""}`,
      });
      return;
    }

    const device = deps.auth.verify(tokenOf(req));
    if (!device) {
      json(res, 401, { error: "unpaired" });
      return;
    }

    if (!post) {
      if (url.pathname === "/api/state") {
        json(res, 200, { cards: deps.cards(), prompts: deps.prompts(), runs: deps.runs() });
        return;
      }
      const card = url.searchParams.get("card");
      if (url.pathname === "/api/events") {
        if (card !== null && !hasCard(card)) {
          json(res, 404, { error: "no_card" });
          return;
        }
        await openStream(req, res, device.id, card);
        return;
      }
      if (url.pathname === "/api/chat") {
        if (!hasCard(card)) {
          json(res, 404, { error: "no_card" });
          return;
        }
        const pages = Number(url.searchParams.get("pages")) || 1;
        json(res, 200, { chat: await deps.chat(card, url.searchParams.get("rev") ?? "", pages) });
        return;
      }
      if (url.pathname === "/api/changes" || url.pathname === "/api/diff" || url.pathname === "/api/file") {
        if (!hasCard(card)) {
          json(res, 404, { error: "no_card" });
          return;
        }
        const target = url.searchParams.get("path") ?? "";
        const found =
          url.pathname === "/api/changes"
            ? await deps.changes(card)
            : url.pathname === "/api/diff"
              ? await deps.diff(card, target)
              : await deps.file(card, target);
        json(res, found && !("error" in found) ? 200 : 404, found ?? { error: "no_card" });
        return;
      }
      if (url.pathname === "/api/run") {
        const q = (name: string) => url.searchParams.get(name) ?? "";
        const log = hasCard(card) ? deps.runLog(card, q("run"), q("step")) : null;
        json(res, log === null ? 404 : 200, log === null ? { error: "gone" } : { log });
        return;
      }
      if (url.pathname === "/api/usage") {
        json(res, 200, await deps.usage());
        return;
      }
      if (url.pathname === "/api/mode") {
        if (!hasCard(card)) json(res, 404, { error: "no_card" });
        else json(res, 200, { mode: await deps.mode(card) });
        return;
      }
      if (url.pathname === "/api/push") {
        // Browsers only allow notifications on https.
        json(res, 200, { key: secure ? deps.push.publicKey() : null });
        return;
      }
      if (url.pathname === "/api/folders") {
        json(res, 200, { folders: await deps.folders() });
        return;
      }
      if (url.pathname === "/api/browse") {
        const listing = await deps.browse(url.searchParams.get("path") ?? "");
        json(res, listing ? 200 : 404, listing ?? { error: "no_folder" });
        return;
      }
      if (url.pathname === "/api/docs") {
        json(res, 200, { docs: await deps.docs.list() });
        return;
      }
      if (url.pathname === "/api/doc") {
        const doc = await deps.docs.read(url.searchParams.get("id") ?? "");
        if ("error" in doc) {
          json(res, doc.error === "too_big" ? 413 : 404, { error: doc.error });
          return;
        }
        const headers = {
          "Content-Type": doc.type,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          // Whatever the file holds, it never runs as a page of this site.
          "Content-Security-Policy": "default-src 'none'; sandbox",
        };
        if ("file" in doc) sendFile(req, res, doc.file, doc.size, headers);
        else res.writeHead(200, headers).end(doc.data);
        return;
      }
      json(res, 404, { error: "not_found" });
      return;
    }

    const body = await readBody(req, url.pathname === "/api/send" ? MAX_SEND_BODY : MAX_BODY);
    if (!body) {
      json(res, 400, { error: "bad_request" });
      return;
    }
    if (url.pathname === "/api/run-stop") {
      const ok = hasCard(body.card) && typeof body.run === "string" && deps.stopRun(body.card, body.run);
      json(res, ok ? 200 : 409, ok ? { ok: true } : { error: "gone" });
      return;
    }
    if (url.pathname === "/api/answer") {
      const ok =
        typeof body.id === "string" &&
        !!body.answer &&
        typeof body.answer === "object" &&
        deps.answer(body.id, body.answer as ClaudePromptAnswer);
      // 409: already answered on the Mac (or elsewhere).
      json(res, ok ? 200 : 409, ok ? { ok: true } : { error: "gone" });
      return;
    }
    if (url.pathname === "/api/send") {
      const text = typeof body.text === "string" ? body.text : "";
      const images = jpegs(body.images);
      if (!hasCard(body.card)) json(res, 404, { error: "no_card" });
      else if (!images) json(res, 400, { error: "bad_image" });
      else if ((!text.trim() && !images.length) || text.length > REMOTE_MAX_TEXT) json(res, 400, { error: "bad_text" });
      else {
        const sent = await deps.send(body.card, text, images);
        json(res, "ok" in sent ? 200 : 409, sent);
      }
      return;
    }
    if (url.pathname === "/api/push") {
      // null: switched off on the phone.
      if (body.subscription === null) deps.push.remove(device.id);
      const ok = body.subscription === null || (secure && deps.push.subscribe(device.id, body.subscription));
      // A tap on the phone wins over an earlier "off" on the Mac; re-subscribing by itself does not.
      if (ok && body.tapped === true) deps.push.setMuted(device.id, false);
      deps.onDevicesChanged();
      json(res, ok ? 200 : 400, ok ? { ok: true } : { error: "bad_subscription" });
      return;
    }
    if (url.pathname === "/api/stop") {
      if (!hasCard(body.card)) json(res, 404, { error: "no_card" });
      else if (!deps.stop(body.card)) json(res, 409, { error: "awaiting" });
      else json(res, 200, { ok: true });
      return;
    }
    if (url.pathname === "/api/close") {
      if (!hasCard(body.card)) json(res, 404, { error: "no_card" });
      else if (!(await deps.close(body.card))) json(res, 409, { error: "not_closed" });
      else json(res, 200, { ok: true });
      return;
    }
    if (url.pathname === "/api/create") {
      const { folder, path: rel, agent } = body;
      if (!isRemoteAgent(agent) || (typeof folder !== "string" && typeof rel !== "string"))
        json(res, 400, { error: "bad_request" });
      else {
        const made = await (typeof folder === "string" ? deps.create(folder, agent) : deps.createAt(rel as string, agent));
        json(res, "cardId" in made ? 200 : 409, made);
      }
      return;
    }
    if (url.pathname === "/api/preview") {
      const shot = await deps.preview(typeof body.url === "string" ? body.url : "");
      json(res, "image" in shot ? 200 : 409, shot);
      return;
    }
    if (url.pathname === "/api/usage") {
      deps.setUsageAlert(body.alert === true);
      json(res, 200, { ok: true });
      return;
    }
    if (url.pathname === "/api/mode") {
      if (!hasCard(body.card)) json(res, 404, { error: "no_card" });
      else if (!isRemoteMode(body.mode)) json(res, 400, { error: "bad_mode" });
      else {
        const set = await deps.setMode(body.card, body.mode);
        json(res, "mode" in set ? 200 : 409, set);
      }
      return;
    }
    if (url.pathname === "/api/key") {
      if (!hasCard(body.card)) json(res, 404, { error: "no_card" });
      else if (!isRemoteKey(body.key)) json(res, 400, { error: "bad_key" });
      else if (!deps.key(body.card, body.key)) json(res, 409, { error: "gone" });
      else json(res, 200, { ok: true });
      return;
    }
    json(res, 404, { error: "not_found" });
  }

  return {
    /** Resolves with the bound port. With `tls`, https under the certificate's name. */
    start(address: string, port: number, tls?: RemoteTls | null): Promise<number> {
      return new Promise((resolve, reject) => {
        const listener = (req: IncomingMessage, res: ServerResponse) => {
          handle(req, res).catch(() => {
            if (!res.headersSent) json(res, 500, { error: "failed" });
            else res.destroy();
          });
        };
        const next = tls ? createTlsServer({ cert: tls.cert, key: tls.key }, listener) : createServer(listener);
        next.once("error", reject);
        next.listen(port, address, () => {
          const bound = next.address();
          if (!bound || typeof bound === "string") {
            next.close();
            reject(new Error("remote server failed to bind"));
            return;
          }
          next.off("error", reject);
          next.on("error", () => {});
          server = next;
          secure = !!tls;
          host = `${tls ? tls.host : address}:${bound.port}`;
          origin = `${tls ? "https" : "http"}://${host}`;
          ping = setInterval(() => {
            for (const c of clients) emit(c, "ping", 0);
          }, PING_MS);
          resolve(bound.port);
        });
      });
    },

    /** A renewed certificate, without dropping anyone. */
    renew(tls: RemoteTls): void {
      if (server && secure) (server as TlsServer).setSecureContext({ cert: tls.cert, key: tls.key });
    },

    stop(): void {
      if (ping) clearInterval(ping);
      ping = null;
      for (const c of clients) c.res.destroy();
      clients.clear();
      server?.close();
      server?.closeAllConnections();
      server = null;
    },

    url(): string | null {
      return server ? origin : null;
    },

    /** Cards, statuses or prompts changed. */
    publishState(): void {
      if (!clients.size) return;
      const state = { cards: deps.cards(), prompts: deps.prompts(), runs: deps.runs() };
      for (const c of clients) emit(c, "state", state);
    },

    output(cardId: string, data: string): void {
      for (const c of clients) {
        if (c.term !== cardId) continue;
        if (c.held) c.held.push(data);
        else emit(c, "out", data);
      }
    },

    resized(cardId: string, cols: number, rows: number): void {
      for (const c of clients) if (c.term === cardId) emit(c, "size", { cols, rows });
    },

    kick(deviceId: string): void {
      for (const c of clients) if (c.deviceId === deviceId) c.res.destroy();
    },

    connected(): Set<string> {
      return new Set([...clients].map((c) => c.deviceId));
    },
  };
}
