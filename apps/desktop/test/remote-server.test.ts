import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, truncateSync } from "node:fs";
import { request } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAlertTracker } from "../electron/remote/alerts";
import { createRemotePush, parseSubscription } from "../electron/remote/push";
import { plainPreview } from "../src/shared/remote-core";
import { createRemoteAuth, PAIR_CODE_TTL_MS } from "../electron/remote/auth";
import { createRemoteControl, type RemoteSession } from "../electron/remote/control";
import { isTailscaleIPv4, tailscaleAddress } from "../electron/remote/tailscale";
import { AWAITING_APPROVAL_ERROR, notePromptClose, notePromptOpen } from "../electron/inbox/paste";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "drift-remote-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("tailscale address", () => {
  const v4 = (address: string) => ({ family: "IPv4", address, internal: false }) as os.NetworkInterfaceInfo;

  it("accepts only 100.64.0.0/10", () => {
    expect(isTailscaleIPv4("100.64.0.1")).toBe(true);
    expect(isTailscaleIPv4("100.127.255.254")).toBe(true);
    for (const a of ["100.63.0.1", "100.128.0.1", "192.168.0.2", "0.0.0.0", "nope"]) {
      expect(isTailscaleIPv4(a)).toBe(false);
    }
  });

  it("ignores a physical interface in the same block", () => {
    expect(tailscaleAddress({ en0: [v4("100.70.0.1")] })).toBeNull();
    expect(tailscaleAddress({ en0: [v4("192.168.0.2")], utun4: [v4("100.101.1.2")] })).toBe("100.101.1.2");
  });
});

describe("pairing", () => {
  const make = (now = () => 1000) => createRemoteAuth({ file: path.join(dir, "devices.json"), now });

  it("uses a code once and keeps only the token hash", () => {
    const auth = make();
    const code = auth.newCode();
    const paired = auth.pair(code, "iPhone")!;
    expect(auth.pair(code, "again")).toBeNull();
    expect(auth.verify(paired.token)?.name).toBe("iPhone");
    expect(auth.verify("wrong")).toBeNull();
    const file = path.join(dir, "devices.json");
    expect(readFileSync(file, "utf8")).not.toContain(paired.token);
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    // Survives a restart.
    expect(make().verify(paired.token)).not.toBeNull();
  });

  it("rejects an expired code", () => {
    let time = 0;
    const auth = make(() => time);
    const code = auth.newCode();
    time = PAIR_CODE_TTL_MS + 1;
    expect(auth.pair(code, "x")).toBeNull();
  });

  it("drops the code after repeated wrong guesses", () => {
    const auth = make();
    const code = auth.newCode();
    for (let i = 0; i < 5; i += 1) expect(auth.pair("guess", "x")).toBeNull();
    expect(auth.pair(code, "x")).toBeNull();
  });

  it("forgets a revoked device", () => {
    const auth = make();
    const paired = auth.pair(auth.newCode(), "x")!;
    expect(auth.revoke(paired.device.id)).toBe(true);
    expect(auth.verify(paired.token)).toBeNull();
  });
});

describe("remote server", () => {
  let writes: [string, string][];
  let sessions: RemoteSession[];
  let dismissed: string[];
  let control: ReturnType<typeof createRemoteControl>;
  let origin: string;
  let cookie: string;
  let board: unknown[];
  let created: [string, string][];
  let interrupted: string[];
  let closed: string[];
  const released = vi.fn();

  const post = (route: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${origin}${route}`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", Cookie: cookie, ...headers },
      body: JSON.stringify(body),
    });
  const get = (route: string, headers: Record<string, string> = {}) =>
    fetch(`${origin}${route}`, { headers: { Cookie: cookie, ...headers } });

  beforeEach(async () => {
    writes = [];
    dismissed = [];
    created = [];
    interrupted = [];
    closed = [];
    released.mockClear();
    sessions = [
      { cardId: "c1", tabId: "t1", title: "Agent", cwd: "/x/proj", sessionId: "s", status: "idle" },
    ];
    mkdirSync(path.join(dir, "static"));
    writeFileSync(path.join(dir, "static", "index.html"), "<!doctype html>page");
    writeFileSync(path.join(dir, "secret.txt"), "secret");
    writeFileSync(path.join(dir, "plan.md"), "# 계획");
    writeFileSync(path.join(dir, "page.html"), "<script>alert(1)</script>");
    board = [
      { id: "d1", kind: "artifact", title: "계획", path: path.join(dir, "plan.md") },
      { id: "d2", kind: "artifact", title: "", path: path.join(dir, "page.html") },
      { id: "d3", kind: "artifact", title: "ssh", path: "/etc/hosts", remote: true },
      { id: "d4", kind: "journal", title: "메모", noteId: "n1" },
      { id: "d5", kind: "pdf", title: "없는 파일", path: path.join(dir, "gone.pdf") },
      { id: "t1", kind: "terminal", title: "shell", tabId: "t9" },
    ];
    control = createRemoteControl({
      dataDir: () => dir,
      staticDir: path.join(dir, "static"),
      sessions: () => sessions,
      home: () => path.join(dir, "home"),
      folders: async () => [{ path: "/x/proj", at: 2 }, { path: "/y/proj", at: 1 }, { path: "/z/new", at: 3 }],
      interrupt: (id) => interrupted.push(id),
      close: async (id) => (closed.push(id), sessions[0]!.title !== "stuck"),
      create: async (cwd, agent) => (created.push([cwd, agent]), { cardId: "c2" }),
      docs: {
        board: async () => ({ cards: board }),
        note: async (id) => (id === "n1" ? { body: "# 메모" } : null),
      },
      tabSize: () => ({ cols: 40, rows: 10 }),
      redraw: () => {},
      write: (tabId, data) => (writes.push([tabId, data]), true),
      chat: async () => ({
        rev: "r1",
        todos: [],
        items: [
          { id: "1", kind: "user", text: "질문" },
          { id: "2", kind: "assistant", text: "마지막\n답변", at: "2026-01-02T03:04:00Z" },
          { id: "3", kind: "tool", name: "Bash", summary: "ls", done: true },
        ],
      }),
      prompts: { list: () => [], answer: () => true, dismissCard: (id) => dismissed.push(id) },
      keepAwake: () => released,
      onStatus: () => {},
      address: () => "127.0.0.1",
      port: 0,
    });
    origin = (await control.setEnabled(true)).url!;
    const code = new URL(control.pairingUrl()!).hash.slice("#code=".length);
    cookie = "";
    const res = await post("/api/pair", { code, name: "iPhone" });
    const setCookie = res.headers.get("set-cookie")!;
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    cookie = setCookie.split(";")[0]!;
  });
  afterEach(() => control.dispose());

  it("stops accepting a code once the QR is closed", async () => {
    const code = new URL(control.pairingUrl()!).hash.slice("#code=".length);
    control.cancelPairing();
    expect((await post("/api/pair", { code, name: "x" })).status).toBe(401);
  });

  it("has nothing to test-notify without https", async () => {
    const [device] = control.status().devices;
    expect(device!.notify).toBe("none");
    expect(await control.testNotify(device!.id)).toBe(false);
  });

  it("reads only the documents open on the board, never as a page", async () => {
    const { docs } = (await (await get("/api/docs")).json()) as { docs: { id: string; kind: string }[] };
    expect(docs.map((d) => [d.id, d.kind])).toEqual([
      ["d1", "markdown"],
      ["d2", "text"],
      ["d4", "markdown"],
      ["d5", "pdf"],
    ]);
    expect(await (await get("/api/doc?id=d1")).text()).toBe("# 계획");
    expect(await (await get("/api/doc?id=d4")).text()).toBe("# 메모");
    const html = await get("/api/doc?id=d2");
    expect(html.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(html.headers.get("content-security-policy")).toContain("sandbox");
    for (const id of ["d3", "d5", "t1", path.join(dir, "secret.txt"), ""]) {
      expect((await get(`/api/doc?id=${encodeURIComponent(id)}`)).status).toBe(404);
    }
    cookie = "";
    expect((await get("/api/docs")).status).toBe(401);
    expect((await get("/api/doc?id=d1")).status).toBe(401);
  });

  it("hands a big PDF over in the pieces the phone asks for", async () => {
    const file = path.join(dir, "big.pdf");
    writeFileSync(file, "%PDF-1.7\n");
    truncateSync(file, 40 * 1024 * 1024);
    board.push({ id: "d6", kind: "pdf", title: "big", path: file });
    const range = (value: string) => fetch(`${origin}/api/doc?id=d6`, { headers: { cookie, range: value } });

    const whole = await get("/api/doc?id=d6");
    expect(whole.status).toBe(200);
    expect(whole.headers.get("accept-ranges")).toBe("bytes");
    expect(whole.headers.get("content-length")).toBe(String(40 * 1024 * 1024));
    await whole.body!.cancel();

    const part = await range("bytes=0-7");
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 0-7/${40 * 1024 * 1024}`);
    expect(await part.text()).toBe("%PDF-1.7");

    expect((await range(`bytes=${40 * 1024 * 1024}-`)).status).toBe(416);
    cookie = "";
    expect((await range("bytes=0-7")).status).toBe(401);
  });

  it("starts a session only in a folder the Mac offered", async () => {
    const { folders } = (await (await get("/api/folders")).json()) as {
      folders: { id: string; name: string; parent: string }[];
    };
    // Most recently used first.
    expect(folders.map((f) => [f.name, f.parent])).toEqual([["new", "z"], ["proj", "x"], ["proj", "y"]]);
    expect(JSON.stringify(folders)).not.toContain("/x/proj");

    const ok = await post("/api/create", { folder: folders[2]!.id, agent: "codex" });
    expect(await ok.json()).toEqual({ cardId: "c2" });
    expect(created).toEqual([["/y/proj", "codex"]]);

    expect((await post("/api/create", { folder: "/etc", agent: "claude" })).status).toBe(409);
    expect((await post("/api/create", { folder: folders[0]!.id, agent: "sh" })).status).toBe(400);
    cookie = "";
    expect((await post("/api/create", { folder: folders[0]!.id, agent: "claude" })).status).toBe(401);
    expect((await get("/api/folders")).status).toBe(401);
    expect(created).toHaveLength(1);
  });

  it("browses folders under home only, and starts a session in one", async () => {
    const home = path.join(dir, "home");
    for (const folder of ["work/app", ".ssh", "Library/Keychains", "work/.git"]) {
      mkdirSync(path.join(home, folder), { recursive: true });
    }
    writeFileSync(path.join(home, "note.txt"), "x");
    symlinkSync(dir, path.join(home, "outside"), "junction");
    symlinkSync(path.join(home, ".ssh"), path.join(home, "keys"), "junction");
    symlinkSync(path.join(home, "work"), path.join(home, "shortcut"), "junction");

    const list = async (rel: string) => (await get(`/api/browse?path=${encodeURIComponent(rel)}`)).json();
    expect(await list("")).toEqual({ path: "", dirs: ["shortcut", "work"] });
    expect(await list("work")).toEqual({ path: "work", dirs: ["app"] });

    const bad = ["..", "../static", "/etc", ".ssh", "keys", "outside", "outside/static", "library", "Library/Keychains", "work/.git", "note.txt", "gone"];
    for (const rel of bad) {
      expect((await get(`/api/browse?path=${encodeURIComponent(rel)}`)).status, rel).toBe(404);
      expect((await post("/api/create", { path: rel, agent: "claude" })).status, rel).toBe(409);
    }
    expect(created).toEqual([]);

    expect((await post("/api/create", { path: "shortcut/app", agent: "claude" })).status).toBe(200);
    expect(created).toEqual([[realpathSync.native(path.join(home, "work", "app")), "claude"]]);
    expect((await post("/api/create", { agent: "claude" })).status).toBe(400);

    cookie = "";
    expect((await get("/api/browse?path=")).status).toBe(401);
  });

  it("types photos in as file paths, then presses Enter", async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
    const res = await post("/api/send", { card: "c1", text: "이거 봐줘", images: [jpeg.toString("base64")] });
    expect(res.status).toBe(200);
    const typed = writes.map(([, data]) => data);
    const file = /'(.+\.jpg)'/.exec(typed[0]!)![1]!;
    expect(readFileSync(file)).toEqual(jpeg);
    expect(typed.slice(1)).toEqual([" ", "\x1b[200~이거 봐줘\x1b[201~", "\r"]);
    for (const images of [["aGVsbG8="], "x", Array(5).fill(jpeg.toString("base64"))]) {
      expect((await post("/api/send", { card: "c1", text: "", images })).status).toBe(400);
    }
  });

  it("stops a turn, but not while a prompt waits for an answer", async () => {
    expect((await post("/api/stop", { card: "c1" })).status).toBe(200);
    sessions[0]!.status = "waiting";
    expect((await post("/api/stop", { card: "c1" })).status).toBe(409);
    expect(interrupted).toEqual(["c1"]);
  });

  it("closes agent cards only, and says so when the Mac could not", async () => {
    for (const card of ["t1", "other", undefined]) {
      expect((await post("/api/close", { card })).status).toBe(404);
    }
    expect((await post("/api/close", { card: "c1" }, { Cookie: "" })).status).toBe(401);
    expect(closed).toEqual([]);
    expect((await post("/api/close", { card: "c1" })).status).toBe(200);
    sessions[0]!.title = "stuck";
    expect((await post("/api/close", { card: "c1" })).status).toBe(409);
    expect(closed).toEqual(["c1", "c1"]);
  });

  it("tells the phone about an answer that came while its page was closed", async () => {
    const attention = async () =>
      ((await (await get("/api/state")).json()) as { cards: { attention?: { kind: string } }[] }).cards[0]!.attention;
    control.changed();
    for (const status of ["running", "done"]) {
      sessions[0]!.status = status;
      control.changed();
    }
    expect(await attention()).toMatchObject({ kind: "done" });
  });

  it("shows the list's last message without markdown marks", () => {
    expect(plainPreview("## 결과\n- 테스트 **42개** `npm test` [문서](http://a) my_var_name")).toBe(
      "결과 테스트 42개 npm test 문서 my_var_name"
    );
  });

  it("lists each card with its newest message", async () => {
    const state = (await (await get("/api/state")).json()) as { cards: { last?: unknown }[] };
    expect(state.cards[0]!.last).toEqual({ text: "마지막 답변", at: "2026-01-02T03:04:00Z" });
  });

  it("serves the page without a token but nothing else", async () => {
    cookie = "";
    expect(await (await get("/")).text()).toContain("page");
    for (const route of ["/api/state", "/api/events", "/api/chat?card=c1"]) {
      expect((await get(route)).status).toBe(401);
    }
    expect((await post("/api/send", { card: "c1", text: "hi" })).status).toBe(401);
    expect((await get("/api/state", { Cookie: "drift_remote=forged" })).status).toBe(401);
    expect(writes).toEqual([]);
  });

  it("does not leave the page folder", async () => {
    for (const route of ["/..%2fsecret.txt", "/assets/..%2f..%2fsecret.txt"]) {
      expect((await get(route)).status).toBe(404);
    }
  });

  it("refuses another Host or Origin", async () => {
    const status = await new Promise<number>((resolve) => {
      const url = new URL(origin);
      request(
        { host: url.hostname, port: url.port, path: "/api/state", headers: { Host: "evil.example", Cookie: cookie } },
        (res) => (res.resume(), resolve(res.statusCode!))
      ).end();
    });
    expect(status).toBe(403);
    const res = await post("/api/send", { card: "c1", text: "hi" }, { Origin: "http://evil.example" });
    expect(res.status).toBe(403);
    expect(writes).toEqual([]);
  });

  it("lists cards with the folder name only", async () => {
    const state = (await (await get("/api/state")).json()) as { cards: object[] };
    expect(state.cards).toEqual([
      {
        cardId: "c1",
        title: "Agent",
        folder: "proj",
        status: "idle",
        agent: "claude",
        last: { text: "마지막 답변", at: "2026-01-02T03:04:00Z" },
      },
    ]);
  });

  it("types only into agent cards, never a tab id", async () => {
    for (const card of ["t1", "other", undefined]) {
      expect((await post("/api/send", { card, text: "ls" })).status).toBe(404);
      expect((await post("/api/key", { card, key: "enter" })).status).toBe(404);
    }
    expect(writes).toEqual([]);
  });

  it("presses only the listed keys", async () => {
    for (const key of ["a", "rm -rf /\r", "__proto__", "toString"]) {
      expect((await post("/api/key", { card: "c1", key })).status).toBe(400);
    }
    expect((await post("/api/key", { card: "c1", key: "esc" })).status).toBe(200);
    expect(writes).toEqual([["t1", "\x1b"]]);
    expect(dismissed).toEqual(["c1"]);
  });

  it("reads the mode from the screen and never presses it past an approval prompt", async () => {
    control.output("t1", "\u276f \r\n  \u23f5\u23f5 accept edits on (shift+tab to cycle)\r\n");
    expect(await (await get("/api/mode?card=c1")).json()).toEqual({ mode: "acceptEdits" });
    expect((await post("/api/mode", { card: "c1", mode: "bypassPermissions" })).status).toBe(400);
    expect((await post("/api/mode", { card: "c1", mode: "acceptEdits" })).status).toBe(200);
    sessions[0]!.status = "waiting";
    expect((await post("/api/mode", { card: "c1", mode: "auto" })).status).toBe(409);
    expect(writes).toEqual([]);
  });

  it("shows review data for agent cards only and pictures of local pages only", async () => {
    for (const route of ["/api/changes?card=other", "/api/diff?card=t1&path=a", "/api/file?card=other&path=a"]) {
      expect((await get(route)).status).toBe(404);
    }
    expect((await get("/api/changes?card=c1", { Cookie: "" })).status).toBe(401);
    expect((await post("/api/preview", { url: "https://example.com" })).status).toBe(409);
    expect(await (await get("/api/usage")).json()).toEqual({ windows: [], alert: false });
    await post("/api/usage", { alert: true });
    expect(await (await get("/api/usage")).json()).toMatchObject({ alert: true });
  });

  it("pastes a prompt and presses Enter", async () => {
    expect((await post("/api/send", { card: "c1", text: "안녕\x1b[201~\n둘째" })).status).toBe(200);
    expect(writes).toEqual([["t1", "\x1b[200~안녕[201~\n둘째\x1b[201~\r"]]);
  });

  it("sends nothing while a card waits for approval", async () => {
    sessions[0]!.status = "waiting";
    const res = await post("/api/send", { card: "c1", text: "hi" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: AWAITING_APPROVAL_ERROR });
    sessions[0]!.status = "idle";
    notePromptOpen("c1", "p1");
    expect((await post("/api/send", { card: "c1", text: "hi" })).status).toBe(409);
    notePromptClose("c1", "p1");
    expect(writes).toEqual([]);
  });

  it("sends the current screen, then what follows", async () => {
    control.output("t1", "before ");
    const stop = new AbortController();
    const res = await fetch(`${origin}/api/events?card=c1`, { headers: { Cookie: cookie }, signal: stop.signal });
    const reader = res.body!.getReader();
    let seen = "";
    const until = async (text: string) => {
      while (!seen.includes(text)) seen += new TextDecoder().decode((await reader.read()).value);
    };
    await until("event: screen");
    await until("before");
    control.output("t1", "after");
    await until('event: out\ndata: "after"');
    expect(control.status().devices[0]!.connected).toBe(true);
    stop.abort();
  });

  it("cuts off a revoked phone", async () => {
    const id = control.status().devices[0]!.id;
    control.revoke(id);
    expect((await get("/api/state")).status).toBe(401);
  });

  it("stops listening and lets the Mac sleep when turned off", async () => {
    const status = await control.setEnabled(false);
    expect(status.url).toBeNull();
    expect(released).toHaveBeenCalledTimes(1);
    await expect(get("/api/state")).rejects.toThrow();
  });
});

describe("phone notifications", () => {
  it("speaks up only for a new wait, or the end of a turn", () => {
    const alerts = createAlertTracker();
    let now = 0;
    const feed = (status: string, asking = false) => alerts([{ cardId: "a", status, asking }], { away: true, now: (now += 180_000) }).map((a) => a.kind);
    expect(feed("done")).toEqual([]);
    expect(feed("running")).toEqual([]);
    expect(feed("running", true)).toEqual(["waiting"]);
    expect(feed("running", true)).toEqual([]);
    expect(feed("running")).toEqual([]);
    expect(feed("done")).toEqual(["done"]);
    expect(feed("idle")).toEqual([]);
    expect(feed("done")).toEqual([]);
  });

  const gate = () => {
    const alerts = createAlertTracker();
    const state = { away: true, now: 0 };
    const feed = (status: string, asking = false) =>
      alerts([{ cardId: "a", status, asking }], state).map((a) => a.kind);
    feed("idle");
    return { state, feed };
  };

  it("says a turn finished only when it took three minutes", () => {
    const { state, feed } = gate();
    feed("running");
    state.now = 179_999;
    expect(feed("done")).toEqual([]);
    feed("running");
    state.now += 100_000;
    feed("running", true);
    state.now += 80_000;
    feed("running");
    expect(feed("done")).toEqual(["done"]);
  });

  it("stays quiet at the Mac, except for a wait still open when the person leaves", () => {
    const { state, feed } = gate();
    state.away = false;
    feed("running");
    state.now = 600_000;
    expect(feed("done")).toEqual([]);
    state.away = true;
    expect(feed("done")).toEqual([]);

    state.away = false;
    feed("running");
    expect(feed("running", true)).toEqual([]);
    state.away = true;
    expect(feed("running", true)).toEqual(["waiting"]);
    expect(feed("running", true)).toEqual([]);

    state.away = false;
    feed("running");
    expect(feed("running", true)).toEqual([]);
    feed("running");
    state.away = true;
    expect(feed("running")).toEqual([]);

    state.away = false;
    expect(feed("error")).toEqual([]);
  });

  it("only posts to real push services, and forgets a dropped subscription", async () => {
    const keys = { p256dh: "p", auth: "a" };
    const good = { endpoint: "https://web.push.apple.com/abc", keys };
    for (const endpoint of ["http://web.push.apple.com/a", "https://127.0.0.1/a", "https://push.apple.com.evil.test/a", "https://fcm.googleapis.com:8443/a"]) {
      expect(parseSubscription({ endpoint, keys })).toBeNull();
    }
    const send = vi.fn().mockRejectedValue({ statusCode: 410 });
    const push = createRemotePush({ file: () => path.join(dir, "push.json"), send });
    expect(push.subscribe("d1", good)).toBe(true);
    const message = { title: "t", body: "b", cardId: "c" };
    await push.notify(message, "https://x.ts.net", new Set(["d1"]));
    expect(send).not.toHaveBeenCalled();
    await push.notify(message, "https://x.ts.net", new Set());
    await push.notify(message, "https://x.ts.net", new Set());
    expect(send).toHaveBeenCalledTimes(1);
  });
});
