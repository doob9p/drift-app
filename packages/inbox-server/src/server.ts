// Drift 팀 수신함 서버. apps/desktop/electron/inbox/service.ts 가 쓰는 프로토콜을 그대로 받는다.
//   읽기: GET /inbox/<채널>/, /inbox/<채널>/<이름>.md, /inbox/_bundle/…  (Authorization: Bearer <토큰>)
//   나머지: socket.io. 같은 토큰을 handshake 헤더로 확인한다
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Server, type Socket } from "socket.io";
import { ASK_MS, CHANNELS, isChannel, openStore, type Channel, type Question } from "./store.ts";

/** Drift 가 붙는 소켓 경로. 앱의 DEFAULT_SOCKET_PATH 와 같아야 한다 */
export const SOCKET_PATH = "/wannassong/socket.io";
/** 맡은 PC 가 이 시간 안에 답하지 않으면 다른 PC 가 맡을 수 있다 (앱은 10분까지 답한다) */
const CLAIM_MS = 12 * 60_000;
const SWEEP_MS = 3600_000;
/** 토큰이 틀린 연결을 열어 두는 시간 */
const REFUSED_MS = 2000;

type Session = { name: string; channels: Channel[]; qa: string; state: "idle" | "working" };
type Person = { id: string; name: string; version: string; away: boolean; sessions: Session[] };
type Peer = { socket: Socket; person: Person | null; key: string; offered: Set<string> };

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const sha = (s: string) => createHash("sha256").update(s).digest();

export async function startInboxServer(opts: { dataDir: string; token: string; port?: number; host?: string }) {
  const store = openStore(opts.dataDir);
  store.sweep();
  const want = sha(`Bearer ${opts.token}`);
  const authorized = (req: IncomingMessage) => timingSafeEqual(sha(req.headers.authorization ?? ""), want);

  // ── 읽기 (HTTP) ──
  function send(res: ServerResponse, status: number, body: string, type = "application/json; charset=utf-8") {
    res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(body);
  }
  const http = createServer((req, res) => {
    try {
      const { pathname } = new URL(req.url ?? "/", "http://x");
      if (pathname === "/healthz") return send(res, 200, '{"ok":true}');
      if (!authorized(req)) return send(res, 401, '{"error":"unauthorized"}');
      if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, '{"error":"method not allowed"}');
      const m = /^\/inbox\/([^/]+)\/([^/]*)$/.exec(pathname);
      const folder = m?.[1];
      const name = m ? decodeURIComponent(m[2]) : "";
      if (folder === "_bundle") {
        if (!name) return send(res, 200, JSON.stringify(store.listBundles()));
        const text = store.readBundle(name);
        return text == null ? send(res, 404, '{"error":"not found"}') : send(res, 200, text);
      }
      if (isChannel(folder)) {
        if (!name) return send(res, 200, JSON.stringify(store.listChannel(folder)));
        const text = store.readBrief(folder, name);
        return text == null ? send(res, 404, '{"error":"not found"}') : send(res, 200, text, "text/markdown; charset=utf-8");
      }
      send(res, 404, '{"error":"not found"}');
    } catch {
      send(res, 400, '{"error":"bad request"}'); // 깨진 %인코딩 등
    }
  });

  // ── 소켓 ──
  const io = new Server(http, { path: SOCKET_PATH, serveClient: false, maxHttpBufferSize: 20 * 1024 * 1024 });
  io.use((socket, next) => next(authorized(socket.request) ? undefined : new Error("unauthorized")));
  // 토큰이 틀리면 이유만 알려 주고 끊는다. 그냥 두면 아무 말 없는 연결이 45초 동안 자리를 차지한다
  io.engine.on("connection", (raw: { request: IncomingMessage; close: () => void }) => {
    if (!authorized(raw.request)) setTimeout(() => raw.close(), REFUSED_MS).unref();
  });

  const peers = new Map<string, Peer>();
  const claims = new Map<string, { by: string; at: number }>();

  let presenceTimer: NodeJS.Timeout | undefined;
  function presenceSoon() {
    presenceTimer ??= setTimeout(() => {
      presenceTimer = undefined;
      io.emit("presence", [...peers.values()].flatMap((p) => (p.person ? [p.person] : [])));
    }, 50);
  }

  const answers = (p: Peer, ch: Channel) => p.socket.rooms.has(`qa:${ch}`);
  const isAsker = (p: Peer, q: Question) => !!p.key && p.key === q.asker;
  const questionFor = (p: Peer, q: Question) => ({
    id: q.id, to: q.to, question: q.question, from: q.from, at: q.at,
    // 앱은 sid 가 자기 소켓이면 "내 질문" 으로 보고 스스로 답하지 않는다
    sid: isAsker(p, q) ? p.socket.id : "",
  });
  const answerFor = (p: Peer, q: Question) => ({
    id: q.id, to: q.to, question: q.question, from: q.from, text: q.answer, by: q.by, ...(isAsker(p, q) ? { forYou: true } : {}),
  });
  const claimed = (id: string) => {
    const c = claims.get(id);
    return !!c && Date.now() - c.at < CLAIM_MS && peers.has(c.by);
  };

  /** 꺼져 있던 동안의 것: 답할 PC 에는 맡아 둔 질문을, 물은 PC 에는 못 받은 답을 준다 */
  function catchUp(p: Peer) {
    if (!p.person) return;
    for (const q of store.questions()) {
      if (q.answer == null) {
        if (Date.now() - q.at > ASK_MS || p.offered.has(q.id) || claimed(q.id) || !answers(p, q.to)) continue;
        p.offered.add(q.id);
        p.socket.emit("question", questionFor(p, q));
      } else if (!q.told && isAsker(p, q)) {
        p.socket.emit("answer", answerFor(p, q));
        store.saveQuestion({ ...q, told: true });
      }
    }
  }

  io.on("connection", (socket) => {
    const peer: Peer = { socket, person: null, key: "", offered: new Set() };
    peers.set(socket.id, peer);
    /** 이벤트 하나가 잘못돼도 서버가 죽지 않게 하고, 답을 기다리는 쪽에는 이유를 준다 */
    const on = (ev: string, fn: (data: any) => unknown) =>
      socket.on(ev, (...args: unknown[]) => {
        const reply = args.at(-1);
        let out: unknown;
        try { out = fn(typeof args[0] === "function" ? undefined : args[0]); } catch (err) {
          console.error(`[inbox] ${ev}:`, err instanceof Error ? err.message : err);
          out = { error: "서버에서 처리하지 못했습니다" };
        }
        if (typeof reply === "function") reply(out ?? { ok: true });
      });
    const myName = (from: unknown) => str(from, 120).trim() || peer.person?.name || "이름 없음";

    on("hello", (h) => {
      const sessions: Session[] = (Array.isArray(h?.sessions) ? h.sessions.slice(0, 50) : []).map((s: any) => ({
        name: str(s?.name, 120),
        channels: Array.isArray(s?.channels) ? CHANNELS.filter((c) => s.channels.includes(c)) : [],
        qa: isChannel(s?.qa) ? s.qa : "",
        state: s?.state === "working" ? "working" : "idle",
      }));
      peer.key = h?.user && h?.host ? `${str(h.user, 120)}@${str(h.host, 200)}` : "";
      peer.person = { id: socket.id, name: str(h?.name, 60).trim() || peer.key || "이름 없음", version: str(h?.version, 60), away: h?.away === true, sessions };
      presenceSoon();
      catchUp(peer);
    });

    on("subscribe", (list) => {
      const rooms = new Set((Array.isArray(list) ? list : []).filter((r) => isChannel(r) || (typeof r === "string" && r.startsWith("qa:") && isChannel(r.slice(3)))));
      for (const r of socket.rooms) if (r !== socket.id && !rooms.has(r)) void socket.leave(r);
      for (const r of rooms) void socket.join(r);
      catchUp(peer);
    });

    on("upload", (u) => {
      const from = myName(u?.from);
      if (Array.isArray(u?.items)) {
        const bundle = str(u.bundle, 120).trim();
        if (!bundle) return { error: "묶음 이름이 없습니다" };
        if (!u.items.length || u.items.length > 50) return { error: "묶음에는 지시서를 1~50건 넣을 수 있습니다" };
        const items = [];
        for (const x of u.items) {
          const c = store.checkItem(x);
          if ("error" in c) return c;
          items.push(c);
        }
        const r = store.saveBundle(bundle, items, from);
        for (const { item } of items) io.to(item.channel).emit("inbox", { ...item, from });
        return { ok: true, ...r };
      }
      const c = store.checkItem(u);
      if ("error" in c) return c;
      const to: string[] = Array.isArray(u?.to) ? [...new Set<string>(u.to.map(String))].slice(0, 200) : [];
      if (!to.length) {
        store.saveSingle(c.item, c.text, from, false);
        io.to(c.item.channel).emit("inbox", { ...c.item, from });
        return { ok: true, sent: [], missed: [] };
      }
      const here = to.flatMap((id) => { const p = peers.get(id); return p?.person ? [p] : []; });
      // 받을 사람이 없는데 저장하면 아무에게도 안 보이는 지시서가 된다
      if (!here.length) return { error: "고른 사람이 접속해 있지 않습니다" };
      store.saveSingle(c.item, c.text, from, true);
      for (const p of here) p.socket.emit("inbox", { ...c.item, from, direct: true });
      return { ok: true, sent: here.map((p) => p.person!.name), missed: to.filter((id) => !here.some((p) => p.socket.id === id)) };
    });

    on("inbox:done", (d) => {
      if (!isChannel(d?.channel) || typeof d?.name !== "string") return { error: "지시서를 찾지 못했습니다" };
      const h = { channel: d.channel as Channel, name: d.name, by: peer.person?.name ?? "숨김 사용자", how: d.how === "run" ? "run" : "put", at: Date.now() };
      if (!store.addHandled(h)) return { error: "지시서를 찾지 못했습니다" };
      io.emit("inbox:handled", h);
    });
    on("inbox:handled-list", () => ({ items: store.handled() }));

    on("ask", (a) => {
      if (!isChannel(a?.to)) return { error: "없는 채널입니다" };
      const question = str(a?.question, 100_000).trim();
      if (!question) return { error: "질문이 비었습니다" };
      const q: Question = { id: randomUUID(), to: a.to, question, from: myName(a?.from), at: Date.now(), answer: null, by: null, answeredAt: null, asker: peer.key, told: false };
      store.saveQuestion(q);
      let listeners = 0;
      for (const p of peers.values()) {
        if (p !== peer && answers(p, q.to) && !isAsker(p, q)) { listeners++; p.offered.add(q.id); }
        p.socket.emit("question", p === peer ? { ...questionFor(p, q), sid: socket.id } : questionFor(p, q));
      }
      return { id: q.id, listeners };
    });
    on("claim", (c) => {
      const q = store.questions().find((x) => x.id === c?.id);
      if (!q || q.answer != null || claimed(q.id)) return { ok: false };
      claims.set(q.id, { by: socket.id, at: Date.now() });
      return { ok: true };
    });
    on("answer", (a) => {
      const q = store.questions().find((x) => x.id === a?.id);
      if (!q || q.answer != null) return { error: "이미 답했거나 없는 질문입니다" };
      if (claimed(q.id) && claims.get(q.id)?.by !== socket.id) return { error: "다른 PC 가 답하는 중입니다" };
      const text = str(a?.text, 1024 * 1024);
      if (!text.trim()) return { error: "답이 비었습니다" };
      const done: Question = { ...q, answer: text, by: myName(a?.by), answeredAt: Date.now() };
      done.told = [...peers.values()].some((p) => isAsker(p, done));
      claims.delete(q.id);
      store.saveQuestion(done);
      for (const p of peers.values()) p.socket.emit("answer", answerFor(p, done));
    });
    on("qa:list", () => ({ items: store.questions().map(({ asker: _a, told: _t, ...q }) => q) }));

    socket.on("disconnect", () => {
      peers.delete(socket.id);
      presenceSoon();
    });
  });

  const sweeper = setInterval(() => store.sweep(), SWEEP_MS);
  sweeper.unref();

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(opts.port ?? 8787, opts.host ?? "0.0.0.0", () => resolve());
  });
  return {
    port: (http.address() as AddressInfo).port,
    async close() {
      clearInterval(sweeper);
      await io.close(); // http 도 함께 닫는다
      clearTimeout(presenceTimer);
    },
  };
}
