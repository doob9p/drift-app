import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { newId, readJsonSafe, writeFileAtomic } from "@drift/core";
import {
  classifyTick,
  nextDueAt,
  normalizeSchedule,
  type AutomationSchedule,
} from "./automations-schedule";
import type { ClaudePrintResult } from "./claude-print";

/**
 * Scheduled Claude actions (the 자동화 tab). Items + a short run history live in
 * userData/drift/automations.json. Runs never fire late: a due time that was
 * slept through / app-was-off is flagged "missed" for the user to run by hand.
 */

export type AutomationMode = "card" | "background";
export type AutomationResult = "ok" | "error" | "opened" | "missed";

export type AutomationAction = {
  kind: "claude";
  cwd: string;
  prompt: string;
  mode: AutomationMode;
  /** Background only: tools Claude may use (default: none). */
  allowedTools?: string[];
};

export type AutomationItem = {
  id: string;
  name: string;
  enabled: boolean;
  schedule: AutomationSchedule;
  action: AutomationAction;
  lastRunAt?: number;
  lastResult?: AutomationResult;
  /** Latest due time already acted on (ran or flagged missed). */
  handledDueAt: number;
  /** Due time that passed unnoticed and still waits for the user. */
  missedDueAt?: number;
};

export type AutomationRun = {
  id: string;
  automationId: string;
  name: string;
  at: number;
  trigger: "schedule" | "manual";
  mode: AutomationMode;
  ok: boolean;
  /** Background result text, or the error. */
  text?: string;
};

export type AutomationsState = {
  items: Array<AutomationItem & { nextRunAt: number | null }>;
  runs: AutomationRun[];
  running: string[];
};

export type AutomationCardRequest = {
  automationId: string;
  title: string;
  cwd: string;
  prompt: string;
};

export type AutomationInput = {
  id?: string;
  name: string;
  enabled?: boolean;
  schedule: AutomationSchedule;
  action: AutomationAction;
};

const MAX_RUNS = 60;
const MAX_TEXT = 20_000;
const TICK_MS = 60_000;

type Deps = {
  dataDir: () => string;
  locale: () => "ko" | "en";
  /** True when the renderer can open a card right now. */
  canOpenCard: () => boolean;
  send: (channel: string, payload: unknown) => void;
  runPrint: (opts: {
    prompt: string;
    cwd?: string;
    timeoutMs?: number;
    allowedTools?: string[];
  }) => Promise<ClaudePrintResult>;
  notify: (input: { title: string; body: string; automationId: string }) => void;
  now?: () => Date;
};

function normalizeAction(raw: unknown): AutomationAction {
  const a = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const tools = Array.isArray(a.allowedTools)
    ? a.allowedTools.filter((x): x is string => typeof x === "string" && x.trim() !== "")
    : undefined;
  return {
    kind: "claude",
    cwd: typeof a.cwd === "string" && a.cwd.trim() ? a.cwd.trim() : os.homedir(),
    prompt: typeof a.prompt === "string" ? a.prompt.trim() : "",
    mode: a.mode === "background" ? "background" : "card",
    ...(tools && tools.length ? { allowedTools: tools } : {}),
  };
}

export function normalizeItem(raw: unknown, now: number): AutomationItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && r.id ? r.id : newId();
  const name = typeof r.name === "string" ? r.name.trim() : "";
  const result = r.lastResult;
  return {
    id,
    name: name || "Automation",
    enabled: r.enabled === true,
    schedule: normalizeSchedule(r.schedule),
    action: normalizeAction(r.action),
    lastRunAt: typeof r.lastRunAt === "number" ? r.lastRunAt : undefined,
    lastResult:
      result === "ok" || result === "error" || result === "opened" || result === "missed"
        ? result
        : undefined,
    handledDueAt: typeof r.handledDueAt === "number" ? r.handledDueAt : now,
    missedDueAt: typeof r.missedDueAt === "number" ? r.missedDueAt : undefined,
  };
}

function presets(locale: "ko" | "en", now: number): AutomationItem[] {
  const ko = locale === "ko";
  const base = {
    enabled: false,
    handledDueAt: now,
  };
  return [
    {
      ...base,
      id: newId(),
      name: ko ? "일일보고" : "Daily report",
      schedule: { days: [1, 2, 3, 4, 5], time: "18:00" },
      action: { kind: "claude", cwd: os.homedir(), prompt: "/daily", mode: "card" },
    },
    {
      ...base,
      id: newId(),
      name: ko ? "주간보고" : "Weekly report",
      schedule: { days: [5], time: "17:30" },
      action: { kind: "claude", cwd: os.homedir(), prompt: "/weekly", mode: "card" },
    },
  ];
}

export function createAutomationsService(deps: Deps) {
  const now = () => (deps.now ? deps.now() : new Date());
  const file = () => path.join(deps.dataDir(), "automations.json");
  let items: AutomationItem[] = [];
  let runs: AutomationRun[] = [];
  const running = new Set<string>();
  let loading: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let writing: Promise<void> = Promise.resolve();

  /** Every caller waits for the same first read. */
  function load(): Promise<void> {
    loading ??= readState().catch((err) => {
      loading = null;
      throw err;
    });
    return loading;
  }

  async function readState(): Promise<void> {
    const parsed = await readJsonSafe<{ items?: unknown[]; runs?: unknown[] }>(file(), (v) =>
      Array.isArray((v as { items?: unknown } | null)?.items)
    );
    if (!parsed) {
      // First launch (or unreadable file, kept as a copy): start from the two presets.
      items = presets(deps.locale(), now().getTime());
      runs = [];
      await persist();
      return;
    }
    const t = now().getTime();
    items = (parsed.items ?? [])
      .map((x) => normalizeItem(x, t))
      .filter((x): x is AutomationItem => x !== null);
    runs = (Array.isArray(parsed.runs) ? (parsed.runs as AutomationRun[]) : []).slice(0, MAX_RUNS);
  }

  function persist(): Promise<void> {
    writing = writing
      .catch(() => undefined)
      .then(async () => {
        await mkdir(path.dirname(file()), { recursive: true });
        await writeFileAtomic(file(), JSON.stringify({ items, runs }, null, 2));
      });
    return writing;
  }

  function snapshot(): AutomationsState {
    const t = now();
    return {
      items: items.map((i) => ({
        ...i,
        nextRunAt: i.enabled ? (nextDueAt(i.schedule, t)?.getTime() ?? null) : null,
      })),
      runs,
      running: [...running],
    };
  }

  async function commit(): Promise<AutomationsState> {
    await persist();
    const s = snapshot();
    deps.send("automations:changed", s);
    return s;
  }

  function pushRun(run: Omit<AutomationRun, "id" | "at">, at: number): void {
    runs.unshift({ id: newId(), at, ...run, text: run.text?.slice(0, MAX_TEXT) });
    if (runs.length > MAX_RUNS) runs.length = MAX_RUNS;
  }

  function firstLine(text: string): string {
    const line = text.split("\n").find((l) => l.trim()) ?? "";
    return line.replace(/^[#>*\-\s]+/, "").slice(0, 140);
  }

  /** Executes one automation. Never throws. */
  async function execute(
    item: AutomationItem,
    trigger: "schedule" | "manual"
  ): Promise<{ ok: boolean; error?: string }> {
    if (running.has(item.id)) return { ok: false, error: "already_running" };
    const at = now().getTime();
    const { action } = item;
    if (!action.prompt) return { ok: false, error: "no_prompt" };

    if (action.mode === "card") {
      if (!deps.canOpenCard()) return { ok: false, error: "no_window" };
      deps.send("automations:open-card", {
        automationId: item.id,
        title: item.name,
        cwd: action.cwd,
        prompt: action.prompt,
      } satisfies AutomationCardRequest);
      item.lastRunAt = at;
      item.lastResult = "opened";
      item.missedDueAt = undefined;
      pushRun({ automationId: item.id, name: item.name, trigger, mode: "card", ok: true }, at);
      await commit();
      return { ok: true };
    }

    running.add(item.id);
    let result: ClaudePrintResult;
    try {
      deps.send("automations:changed", snapshot());
      result = await deps.runPrint({
        prompt: action.prompt,
        cwd: action.cwd,
        timeoutMs: 10 * 60_000,
        allowedTools: action.allowedTools,
      });
    } catch (err) {
      result = { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      running.delete(item.id);
    }
    // The item may have been edited while Claude was running.
    item = items.find((i) => i.id === item.id) ?? item;
    const doneAt = now().getTime();
    item.lastRunAt = doneAt;
    item.lastResult = result.ok ? "ok" : "error";
    item.missedDueAt = undefined;
    const text = result.ok ? result.text : result.error;
    pushRun(
      { automationId: item.id, name: item.name, trigger, mode: "background", ok: result.ok, text },
      doneAt
    );
    await commit();
    deps.notify({
      title: item.name,
      body: result.ok ? firstLine(result.text) || "OK" : `⚠ ${firstLine(result.error)}`,
      automationId: item.id,
    });
    return result.ok ? { ok: true } : { ok: false, error: result.error };
  }

  /** One scheduler pass: fire what is due, flag what slipped by. */
  async function check(): Promise<void> {
    await load();
    const nowDate = now();
    let changed = false;
    const missedNames: string[] = [];
    for (const item of items) {
      if (!item.enabled) continue;
      const verdict = classifyTick(item.schedule, item.handledDueAt, nowDate);
      if (verdict.kind === "none") continue;
      item.handledDueAt = verdict.dueAt;
      changed = true;
      if (verdict.kind === "due") {
        // Saved before running, so a quit mid-run does not replay the slot.
        await persist();
        const r = await execute(item, "schedule");
        // Card needs a live window; without one the slot becomes a missed run.
        if (r.ok || r.error !== "no_window") continue;
      }
      item.missedDueAt = verdict.dueAt;
      item.lastResult = "missed";
      missedNames.push(item.name);
    }
    if (changed) await commit();
    if (missedNames.length) {
      const ko = deps.locale() === "ko";
      deps.notify({
        title: ko ? "놓친 자동화" : "Missed automation",
        body: missedNames.join(", "),
        automationId: items.find((i) => i.missedDueAt)?.id ?? "",
      });
    }
  }

  return {
    async list(): Promise<AutomationsState> {
      await load();
      return snapshot();
    },

    async upsert(input: AutomationInput): Promise<AutomationsState> {
      await load();
      const t = now().getTime();
      const existing = input.id ? items.find((i) => i.id === input.id) : undefined;
      const next = normalizeItem(
        {
          ...(existing ?? {}),
          id: existing?.id,
          name: input.name,
          enabled: input.enabled ?? existing?.enabled ?? false,
          schedule: input.schedule,
          action: input.action,
        },
        t
      );
      if (!next) return snapshot();
      // A changed schedule or a fresh enable must not retro-fire earlier slots.
      const scheduleChanged =
        !existing || JSON.stringify(existing.schedule) !== JSON.stringify(next.schedule);
      if (scheduleChanged || (!existing?.enabled && next.enabled)) next.handledDueAt = t;
      if (existing) items[items.indexOf(existing)] = next;
      else items.push(next);
      return commit();
    },

    async setEnabled(id: string, enabled: boolean): Promise<AutomationsState> {
      await load();
      const item = items.find((i) => i.id === id);
      if (!item) return snapshot();
      if (enabled && !item.enabled) item.handledDueAt = now().getTime();
      if (!enabled) item.missedDueAt = undefined;
      item.enabled = enabled;
      return commit();
    },

    async remove(id: string): Promise<AutomationsState> {
      await load();
      items = items.filter((i) => i.id !== id);
      return commit();
    },

    async runNow(id: string): Promise<{ ok: boolean; error?: string }> {
      await load();
      const item = items.find((i) => i.id === id);
      if (!item) return { ok: false, error: "not_found" };
      return execute(item, "manual");
    },

    async dismissMissed(id: string): Promise<AutomationsState> {
      await load();
      const item = items.find((i) => i.id === id);
      if (item) {
        item.missedDueAt = undefined;
        if (item.lastResult === "missed") item.lastResult = undefined;
      }
      return commit();
    },

    check,

    start(): void {
      if (timer) return;
      // First check waits for the renderer (renderer-ready IPC) so a card can open.
      timer = setInterval(() => void check(), TICK_MS);
    },

    stop(): void {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

export type AutomationsService = ReturnType<typeof createAutomationsService>;
