import { mkdtempSync, rmSync, statSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
