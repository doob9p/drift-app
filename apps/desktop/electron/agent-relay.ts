import { safeStorage } from "electron";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  buildAgentPrompt,
  normalizeInterval,
  normalizeRelayUrl,
  normalizeRole,
  type RelayInterval,
} from "./agent-relay-prompt";

/**
 * 에이전트 tab: chat with personal AI agents (Pickle, Vooy, Cue, …) through the
 * user's own relay Worker (services/pickle-relay). Each agent's own scheduled task
 * picks work up there; this service polls for state and notifies on answers.
 * The relay URL + owner key live in userData/drift/agent-relay.json (key encrypted).
 */

export type JobStatus = "pending" | "working" | "needs_confirm" | "done";

export type RelayAgent = { id: string; name: string; createdAt: number; lastSeenAt: number | null };
/** team = handed to a coordinator Claude card that splits it among the agents. */
export type RelayRoom = { id: string; title: string; team: boolean; createdAt: number; updatedAt: number };
export type RelayJob = {
  id: string;
  roomId: string;
  agentId: string;
  status: JobStatus;
  question: string | null;
  updatedAt: number;
};

export type RelayState = {
  configured: boolean;
  url: string;
  /** Interval each agent's last copied setup prompt used (it lives in that agent's schedule). */
  intervals: Record<string, RelayInterval>;
  /** What each agent can do, as the owner wrote it; the coordinator assigns work by it. */
  roles: Record<string, string>;
  agents: RelayAgent[];
  rooms: RelayRoom[];
  /** Open jobs, plus ones finished in the last week. */
  jobs: RelayJob[];
  error: string | null;
  lastSyncAt: number | null;
};

export type RoomMessage = {
  id: string;
  /** "me", "lead" (the coordinator) or an agent id */
  author: string;
  kind: "text" | "question" | "answer";
  text: string;
  targets: string[];
  jobId: string | null;
  /** Material the coordinator passed on with a request (other agents' results). */
  attach: string | null;
  createdAt: number;
};

export type RoomJob = {
  id: string;
  agentId: string;
  messageId: string;
  status: JobStatus;
  question: string | null;
  answer: string | null;
  answerBy: "me" | "lead" | null;
  createdAt: number;
  updatedAt: number;
};

export type RoomDetail = { room: RelayRoom; messages: RoomMessage[]; jobs: RoomJob[] };

type Config = { url: string; keyEnc: string; intervals: Record<string, RelayInterval>; roles: Record<string, string> };

const FAST_MS = 30_000;
const SLOW_MS = 5 * 60_000;
const TIMEOUT_MS = 15_000;

type Deps = {
  dataDir: () => string;
  send: (channel: string, payload: unknown) => void;
  notify: (input: { title: string; body: string; roomId: string }) => void;
};

function encrypt(s: string): string {
  if (safeStorage.isEncryptionAvailable()) return `enc:${safeStorage.encryptString(s).toString("base64")}`;
  return `raw:${s}`;
}

function decrypt(s: string): string {
  if (s.startsWith("enc:")) {
    try {
      return safeStorage.decryptString(Buffer.from(s.slice(4), "base64"));
    } catch {
      return "";
    }
  }
  return s.startsWith("raw:") ? s.slice(4) : "";
}

export function createAgentRelayService(deps: Deps) {
  let config: Config | null = null;
  let key = "";
  let agents: RelayAgent[] = [];
  let rooms: RelayRoom[] = [];
  let jobs: RelayJob[] = [];
  let error: string | null = null;
  let lastSyncAt: number | null = null;
  let loaded = false;
  let timer: NodeJS.Timeout | null = null;
  /** Job status seen on the last sync, to notify only on changes. Null until the first sync. */
  let known: Map<string, JobStatus> | null = null;

  const file = () => path.join(deps.dataDir(), "agent-relay.json");
  /** Config written by the first (Pickle-only) version of this tab. */
  const legacyFile = () => path.join(deps.dataDir(), "pickle.json");

  async function load(): Promise<void> {
    if (loaded) return;
    loaded = true;
    for (const f of [file(), legacyFile()]) {
      try {
        const raw = JSON.parse(await readFile(f, "utf8")) as Partial<Config> & { interval?: unknown };
        const url = normalizeRelayUrl(String(raw.url ?? ""));
        const k = decrypt(String(raw.keyEnc ?? ""));
        if (url && k) {
          const intervals: Record<string, RelayInterval> = {};
          for (const [id, v] of Object.entries(raw.intervals ?? {})) intervals[id] = normalizeInterval(v);
          // The Pickle-only version kept one interval; it was Pickle's.
          if (raw.interval !== undefined && !intervals.pickle) intervals.pickle = normalizeInterval(raw.interval);
          const roles: Record<string, string> = {};
          for (const [id, v] of Object.entries(raw.roles ?? {})) if (normalizeRole(v)) roles[id] = normalizeRole(v);
          config = { url, keyEnc: String(raw.keyEnc), intervals, roles };
          key = k;
          if (f === legacyFile()) await save();
        }
        return;
      } catch {
        /* try the next file */
      }
    }
  }

  async function save(): Promise<void> {
    await mkdir(deps.dataDir(), { recursive: true });
    await writeFile(file(), JSON.stringify(config ?? {}, null, 2), { mode: 0o600 });
  }

  function state(): RelayState {
    return {
      configured: !!config,
      url: config?.url ?? "",
      intervals: { ...(config?.intervals ?? {}) },
      roles: { ...(config?.roles ?? {}) },
      agents,
      rooms,
      jobs,
      error,
      lastSyncAt,
    };
  }

  function emit(): void {
    deps.send("agents:changed", state());
  }

  async function call<T>(
    method: string,
    p: string,
    body?: unknown,
    auth: { url: string; key: string } | null = config ? { url: config.url, key } : null
  ): Promise<T> {
    if (!auth) throw new Error("not_configured");
    const res = await fetch(`${auth.url}${p}`, {
      method,
      headers: {
        authorization: `Bearer ${auth.key}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : `http_${res.status}`);
    return data as T;
  }

  function schedule(): void {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!config) return;
    const open = jobs.some((j) => j.status === "pending" || j.status === "working");
    timer = setTimeout(() => void sync(), open ? FAST_MS : SLOW_MS);
  }

  function notifyChanges(next: RelayJob[]): void {
    const prev = known;
    known = new Map(next.map((j) => [j.id, j.status]));
    if (!prev) return;
    for (const j of next) {
      if (prev.get(j.id) === j.status) continue;
      const name = agents.find((a) => a.id === j.agentId)?.name ?? "";
      const room = rooms.find((r) => r.id === j.roomId)?.title ?? "";
      if (j.status === "done") deps.notify({ title: `${name} · 답이 왔어요`, body: room, roomId: j.roomId });
      else if (j.status === "needs_confirm")
        deps.notify({ title: `${name} · 확인이 필요해요`, body: j.question?.slice(0, 120) || room, roomId: j.roomId });
    }
  }

  async function sync(): Promise<RelayState> {
    await load();
    if (!config) {
      agents = [];
      rooms = [];
      jobs = [];
      emit();
      return state();
    }
    try {
      const data = await call<{ agents: RelayAgent[]; rooms: RelayRoom[]; jobs: RelayJob[] }>("GET", "/api/state");
      agents = data.agents ?? [];
      rooms = data.rooms ?? [];
      const next = data.jobs ?? [];
      notifyChanges(next);
      jobs = next;
      error = null;
      lastSyncAt = Date.now();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    schedule();
    emit();
    return state();
  }

  async function prompt(agentId: string, rotate: boolean, minutes?: number): Promise<string> {
    await load();
    if (!config) throw new Error("not_configured");
    const interval = normalizeInterval(minutes ?? config.intervals[agentId] ?? 5);
    const id = encodeURIComponent(agentId);
    const { token } = await call<{ token: string }>(rotate ? "POST" : "GET", `/api/agents/${id}/token`);
    const name = agents.find((a) => a.id === agentId)?.name ?? "";
    config.intervals[agentId] = interval;
    await save();
    emit();
    return buildAgentPrompt(config.url, token, interval, name);
  }

  return {
    start(): void {
      void sync();
    },
    state: async () => (await load(), state()),
    sync,
    async connect(rawUrl: string, rawKey: string): Promise<RelayState> {
      const url = normalizeRelayUrl(rawUrl);
      const k = rawKey.trim();
      if (!url) throw new Error("invalid_url");
      if (!k) throw new Error("missing_key");
      await call("GET", "/api/state", undefined, { url, key: k });
      const same = config?.url === url;
      config = { url, keyEnc: encrypt(k), intervals: same ? config!.intervals : {}, roles: same ? config!.roles : {} };
      key = k;
      known = null;
      loaded = true;
      await save();
      return sync();
    },
    async disconnect(): Promise<RelayState> {
      config = null;
      key = "";
      agents = [];
      rooms = [];
      jobs = [];
      known = null;
      error = null;
      lastSyncAt = null;
      loaded = true;
      if (timer) clearTimeout(timer);
      timer = null;
      await save();
      emit();
      return state();
    },
    async addAgent(name: string): Promise<{ id: string; state: RelayState }> {
      await load();
      const { id } = await call<{ id: string }>("POST", "/api/agents", { name: String(name ?? "").trim() });
      return { id, state: await sync() };
    },
    async removeAgent(id: string): Promise<RelayState> {
      await call("DELETE", `/api/agents/${encodeURIComponent(id)}`);
      if (config && (id in config.intervals || id in config.roles)) {
        delete config.intervals[id];
        delete config.roles[id];
        await save();
      }
      return sync();
    },
    async setRole(id: string, role: string): Promise<RelayState> {
      await load();
      if (!config) throw new Error("not_configured");
      const r = normalizeRole(role);
      if (r) config.roles[id] = r;
      else delete config.roles[id];
      await save();
      emit();
      return state();
    },
    prompt,
    /** Start a room (roomId null) or add to one; one job per agent. */
    async send(input: {
      roomId: string | null;
      text: string;
      agents: string[];
      /** New room handed to the coordinator instead of to agents. */
      team?: boolean;
    }): Promise<{ roomId: string; state: RelayState }> {
      await load();
      const body = { text: String(input.text ?? "").trim(), agents: input.agents, team: input.team === true };
      let roomId = input.roomId;
      if (roomId) await call("POST", `/api/rooms/${encodeURIComponent(roomId)}/messages`, body);
      else roomId = (await call<{ id: string }>("POST", "/api/rooms", body)).id;
      return { roomId, state: await sync() };
    },
    async room(id: string): Promise<RoomDetail> {
      await load();
      return call<RoomDetail>("GET", `/api/rooms/${encodeURIComponent(id)}`);
    },
    async reply(jobId: string, text: string): Promise<RelayState> {
      await call("POST", `/api/jobs/${encodeURIComponent(jobId)}/reply`, { text: String(text ?? "").trim() });
      return sync();
    },
    /** Coordinator side (MCP tools in a Claude card, see agent-lead.ts). */
    lead: {
      async post(roomId: string, text: string, agents: string[], attach = ""): Promise<void> {
        await load();
        await call("POST", `/api/rooms/${encodeURIComponent(roomId)}/messages`, { text, agents, attach, author: "lead" });
        void sync();
      },
      async reply(jobId: string, text: string): Promise<void> {
        await load();
        await call("POST", `/api/jobs/${encodeURIComponent(jobId)}/reply`, { text, author: "lead" });
        void sync();
      },
    },
    agents: async () => (await load(), agents),
    role: (id: string) => config?.roles[id] ?? "",
    async removeRoom(id: string): Promise<RelayState> {
      await call("DELETE", `/api/rooms/${encodeURIComponent(id)}`);
      return sync();
    },
  };
}

export type AgentRelayService = ReturnType<typeof createAgentRelayService>;
