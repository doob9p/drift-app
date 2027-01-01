import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { io, type Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readHeaders } from "../electron/inbox/auth";
import { SOCKET_PATH, startInboxServer } from "../../../packages/inbox-server/src/server";

const TOKEN = "test-token-0123456789";
let dir: string;
let server: Awaited<ReturnType<typeof startInboxServer>>;
let sockets: Socket[] = [];
const base = () => `http://127.0.0.1:${server.port}`;
const start = async () => { server = await startInboxServer({ dataDir: dir, token: TOKEN, port: 0, host: "127.0.0.1" }); };

beforeEach(async () => { dir = mkdtempSync(path.join(os.tmpdir(), "drift-inbox-")); await start(); });
afterEach(async () => {
  sockets.forEach((s) => s.close());
  sockets = [];
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

function open(token = TOKEN): Socket {
  const s = io(base(), { path: SOCKET_PATH, transports: ["websocket"], extraHeaders: { Authorization: `Bearer ${token}` }, reconnection: false, forceNew: true });
  sockets.push(s);
  return s;
}
/** Joins the way the app does: subscribe, then hello. */
async function join(name: string, rooms: string[] = []): Promise<Socket> {
  const s = open();
  await new Promise<void>((ok, no) => { s.once("connect", ok); s.once("connect_error", no); });
  await s.emitWithAck("subscribe", rooms);
  await s.emitWithAck("hello", { name, user: name, host: "pc", version: "t", sessions: [{ name: "x", channels: rooms.filter((r) => !r.includes(":")), qa: "", state: "idle" }] });
  return s;
}
const next = (s: Socket, ev: string) => new Promise<any>((ok, no) => {
  const t = setTimeout(() => no(new Error(`no ${ev}`)), 2000);
  s.once(ev, (d) => { clearTimeout(t); ok(d); });
});
/** What arrives up to the answer to one more round trip. */
async function collect(s: Socket, ev: string, during: () => Promise<unknown>) {
  const got: any[] = [];
  s.on(ev, (d) => got.push(d));
  await during();
  await s.emitWithAck("qa:list", {});
  return got;
}
const get = (p: string, token: string | null = TOKEN) => fetch(base() + p, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
const list = async (p: string) => (await get(p)).json() as Promise<Array<{ name: string; type: string; mtime: string }>>;
const brief = (name: string, more = {}) => ({ channel: "web", name, text: `# ${name}`, from: "kim", ...more });

describe("token", () => {
  it("does not leave a silent connection without a token open", async () => {
    const ws = new WebSocket(`${base().replace("http", "ws")}${SOCKET_PATH}/?EIO=4&transport=websocket`);
    const closed = new Promise<boolean>((done) => { ws.onclose = () => done(true); setTimeout(() => done(false), 4000); });
    expect(await closed).toBe(true);
  });

  it("is needed to read, and a wrong one is refused with the word the app looks for", async () => {
    expect((await get("/inbox/web/", null)).status).toBe(401);
    expect((await get("/inbox/web/", "nope")).status).toBe(401);
    expect((await get("/inbox/web/")).status).toBe(200);
    expect((await get("/healthz", null)).status).toBe(200);
    const err = await next(open("nope"), "connect_error");
    expect(err.message).toBe("unauthorized");
  });
  it("goes only to the configured server", () => {
    const cfg = { url: "https://a.example:8443", token: "t" };
    expect(readHeaders("https://a.example:8443/inbox/web/", cfg)).toEqual({ Authorization: "Bearer t" });
    for (const other of ["http://a.example:8443/inbox/", "https://a.example/inbox/", "https://b.example:8443/", "junk"]) expect(readHeaders(other, cfg)).toEqual({});
    expect(readHeaders("https://a.example:8443/", { url: cfg.url, token: null })).toEqual({});
  });
});

describe("briefs", () => {
  it("stores one, tells the channel's subscribers and serves it back", async () => {
    const [a, web, ios] = [await join("kim"), await join("lee", ["web"]), await join("park", ["ios"])];
    const other = collect(ios, "inbox", async () => {
      const got = next(web, "inbox");
      expect(await a.emitWithAck("upload", brief("할 일 100%.md"))).toMatchObject({ ok: true });
      expect(await got).toMatchObject({ channel: "web", name: "할 일 100%.md", from: "kim" });
    });
    expect(await other).toEqual([]);
    const [f] = await list("/inbox/web/");
    expect(f).toMatchObject({ name: "할 일 100%.md", type: "file" });
    expect(Date.now() - Date.parse(f.mtime)).toBeLessThan(5000);
    expect(await (await get(`/inbox/web/${encodeURIComponent(f.name)}`)).text()).toBe("# 할 일 100%.md");
  });

  it("sends to picked people only, and marks it so others do not list it", async () => {
    const [a, lee, park] = [await join("kim"), await join("lee", ["web"]), await join("park", ["web"])];
    const seen = await collect(park, "inbox", async () => {
      const got = next(lee, "inbox");
      expect(await a.emitWithAck("upload", brief("d.md", { to: [lee.id, "gone"] }))).toMatchObject({ sent: ["lee"], missed: ["gone"] });
      expect(await got).toMatchObject({ direct: true });
    });
    expect(seen).toEqual([]);
    const [b] = await list("/inbox/_bundle/");
    expect(await (await get(`/inbox/_bundle/${b.name}`)).json()).toMatchObject({ toWho: true, single: true, from: "kim", items: [{ channel: "web", name: "d.md" }] });
    expect(await a.emitWithAck("upload", brief("e.md", { to: ["gone"] }))).toHaveProperty("error");
    expect((await list("/inbox/web/")).map((f) => f.name)).toEqual(["d.md"]);
  });

  it("adds to a bundle sent again under the same name", async () => {
    const a = await join("kim");
    const send = (name: string, channel: string) => a.emitWithAck("upload", { bundle: "b", items: [{ channel, name, text: "x" }], from: "kim" });
    expect(await send("1.md", "web")).toMatchObject({ appended: false, total: 1 });
    expect(await send("2.md", "back")).toMatchObject({ appended: true, total: 2 });
  });

  it("refuses names that leave the folder, unknown channels, and empty or huge text", async () => {
    const a = await join("kim");
    for (const bad of [brief("../x.md"), brief("a/b.md"), brief(".h.md"), brief("x.txt"), brief("x.md", { channel: "etc" }), brief("x.md", { text: " " }), brief("x.md", { text: "a".repeat(1024 * 1024 + 1) })])
      expect(await a.emitWithAck("upload", bad)).toHaveProperty("error");
    expect(await a.emitWithAck("upload", null)).toHaveProperty("error");
    writeFileSync(path.join(dir, "token"), "secret");
    for (const p of ["/inbox/web/..%2f..%2ftoken", "/inbox/_bundle/..%2ftoken", "/inbox/%2e%2e/token"]) expect((await get(p)).status).toBe(404);
    expect((await get("/inbox/web/%ff")).status).toBe(400);
  });

  it("tells everyone who handled one and remembers it after a restart", async () => {
    const [a, lee] = [await join("kim"), await join("lee", ["web"])];
    await a.emitWithAck("upload", brief("h.md"));
    const told = next(a, "inbox:handled");
    lee.emit("inbox:done", { channel: "web", name: "h.md", how: "run" });
    expect(await told).toMatchObject({ channel: "web", name: "h.md", by: "lee", how: "run" });
    await server.close();
    await start();
    expect(await (await join("kim")).emitWithAck("inbox:handled-list", {})).toMatchObject({ items: [{ name: "h.md", by: "lee" }] });
  });

  it("deletes briefs after three days", async () => {
    await (await join("kim")).emitWithAck("upload", brief("old.md"));
    const old = new Date(Date.now() - 73 * 3600_000);
    utimesSync(path.join(dir, "inbox", "web", "old.md"), old, old);
    await server.close();
    await start();
    expect(await list("/inbox/web/")).toEqual([]);
  });
});

describe("people", () => {
  it("lists who said hello and drops who left", async () => {
    const a = await join("kim");
    const both = next(a, "presence");
    const lee = await join("lee", ["web"]);
    let p = await both;
    if (p.length < 2) p = await next(a, "presence");
    expect(p.find((x: any) => x.name === "lee")).toMatchObject({ id: lee.id, sessions: [{ channels: ["web"] }] });
    const left = next(a, "presence");
    lee.close();
    expect((await left).map((x: any) => x.name)).toEqual(["kim"]);
  });
});

describe("questions", () => {
  const ask = (s: Socket) => s.emitWithAck("ask", { to: "back", question: "필드 이름?", from: "kim / web" });

  it("lets one PC answer and sends the answer back to the asker", async () => {
    const [kim, b1, b2] = [await join("kim"), await join("b1", ["qa:back"]), await join("b2", ["qa:back"])];
    const got = [next(b1, "question"), next(b2, "question")];
    const { id, listeners } = await ask(kim);
    expect(listeners).toBe(2);
    expect((await got[0]).id).toBe(id);
    await got[1];
    expect(await b1.emitWithAck("claim", { id })).toEqual({ ok: true });
    expect(await b2.emitWithAck("claim", { id })).toEqual({ ok: false });
    expect(await b2.emitWithAck("answer", { id, text: "no" })).toHaveProperty("error");
    const answer = next(kim, "answer");
    b1.emit("answer", { id, text: "orderedAt", by: "b1 / api" });
    expect(await answer).toMatchObject({ id, text: "orderedAt", by: "b1 / api", to: "back", forYou: true });
    const { items } = await kim.emitWithAck("qa:list", {});
    expect(items[0]).toMatchObject({ id, answer: "orderedAt" });
    expect(items[0]).not.toHaveProperty("asker");
  });

  it("keeps a question for a PC that comes later, and the answer for an asker who left", async () => {
    const kim = await join("kim");
    const { id, listeners } = await ask(kim);
    expect(listeners).toBe(0);
    kim.close();
    const late = open();
    const q = next(late, "question");
    await new Promise<void>((ok) => late.once("connect", ok));
    late.emit("subscribe", ["qa:back"]);
    late.emit("hello", { name: "b", user: "b", host: "pc" });
    expect((await q).id).toBe(id);
    await late.emitWithAck("claim", { id });
    await late.emitWithAck("answer", { id, text: "ok" });
    const back = open();
    const a = next(back, "answer");
    back.emit("hello", { name: "kim", user: "kim", host: "pc" });
    expect(await a).toMatchObject({ id, text: "ok", forYou: true });
  });

  it("does not hand someone their own question to answer", async () => {
    const kim = await join("kim", ["qa:back"]);
    const q = next(kim, "question");
    expect((await ask(kim)).listeners).toBe(0);
    expect((await q).sid).toBe(kim.id);
  });
});
