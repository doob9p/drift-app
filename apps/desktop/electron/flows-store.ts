import { mkdir } from "node:fs/promises";
import path from "node:path";
import {
  FLOW_TAG_COLORS,
  newId,
  type FlowDef,
  type FlowStep,
  type FlowTag,
  type FlowTagColor,
  readJsonSafe,
  withFileLock,
  writeFileAtomic,
} from "@drift/core";

const TAG_NAME_MAX = 32;

function tagNameKey(name: string): string {
  return name.trim().toLocaleLowerCase();
}

export function normalizeTagName(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().replace(/\s+/g, " ").slice(0, TAG_NAME_MAX) : "";
}

function normalizeTagColor(raw: unknown): FlowTagColor {
  return (FLOW_TAG_COLORS as readonly string[]).includes(raw as string)
    ? (raw as FlowTagColor)
    : "gray";
}

function normalizeTag(raw: unknown): FlowTag | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, unknown>;
  const name = normalizeTagName(t.name);
  if (!name) return null;
  const id = typeof t.id === "string" && t.id ? t.id : newId();
  return { id, name, color: normalizeTagColor(t.color) };
}

/** Unique tag ids, in order; drops anything that is not a non-empty string. */
function normalizeTagIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v === "string" && v && !out.includes(v)) out.push(v);
  }
  return out;
}

function normalizeStep(raw: unknown): FlowStep | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const kind = s.kind;
  if (
    kind !== "local" &&
    kind !== "ssh" &&
    kind !== "approve" &&
    kind !== "upload"
  ) {
    return null;
  }
  const id = typeof s.id === "string" && s.id ? s.id : newId();
  const label =
    typeof s.label === "string" && s.label.trim()
      ? s.label.trim()
      : kind === "approve"
        ? "Approve"
        : kind === "upload"
          ? "Upload"
          : "Command";
  const step: FlowStep = { id, kind, label };
  if (typeof s.command === "string") step.command = s.command;
  if (typeof s.cwd === "string" && s.cwd.trim()) step.cwd = s.cwd.trim();
  if (typeof s.sessionId === "string" && s.sessionId) {
    step.sessionId = s.sessionId;
  }
  if (typeof s.remoteDir === "string" && s.remoteDir.trim()) {
    step.remoteDir = s.remoteDir.trim();
  }
  if (Array.isArray(s.paths)) {
    step.paths = s.paths
      .filter((p): p is string => typeof p === "string")
      .map((p) => p.trim())
      .filter(Boolean);
  }
  if (Array.isArray(s.autoInputs)) {
    step.autoInputs = s.autoInputs
      .filter((p): p is string => typeof p === "string")
      .map((p) => p.replace(/\r$/, ""))
      .filter((p) => p.length > 0);
  } else if (typeof s.autoInputs === "string" && s.autoInputs.trim()) {
    step.autoInputs = s.autoInputs
      .split("\n")
      .map((p) => p.replace(/\r$/, ""))
      .filter((p) => p.length > 0);
  }
  if (typeof s.timeoutMs === "number" && Number.isFinite(s.timeoutMs)) {
    step.timeoutMs = Math.max(1_000, Math.min(3_600_000, s.timeoutMs));
  }
  return step;
}

function normalizeFlow(raw: unknown): FlowDef | null {
  if (!raw || typeof raw !== "object") return null;
  const f = raw as Record<string, unknown>;
  const id = typeof f.id === "string" && f.id ? f.id : newId();
  const name =
    typeof f.name === "string" && f.name.trim() ? f.name.trim() : "Untitled flow";
  const stepsIn = Array.isArray(f.steps) ? f.steps : [];
  const steps = stepsIn
    .map(normalizeStep)
    .filter((s): s is FlowStep => Boolean(s));
  const now = new Date().toISOString();
  const folder =
    typeof f.folder === "string" && f.folder.trim()
      ? f.folder.trim()
      : undefined;
  const projectDir =
    typeof f.projectDir === "string" && f.projectDir.trim()
      ? f.projectDir.trim()
      : undefined;
  const tags = normalizeTagIds(f.tags);
  return {
    id,
    name,
    steps,
    ...(tags.length ? { tags } : {}),
    ...(folder ? { folder } : {}),
    ...(projectDir ? { projectDir } : {}),
    createdAt: typeof f.createdAt === "string" ? f.createdAt : now,
    updatedAt: typeof f.updatedAt === "string" ? f.updatedAt : now,
  };
}

export function createFlowsStore(getDir: () => string) {
  const filePath = () => path.join(getDir(), "flows.json");

  type FileData = { flows: FlowDef[]; tags: FlowTag[] };

  async function loadFile(): Promise<FileData> {
    const parsed = await readJsonSafe(
      filePath(),
      (v) => Array.isArray(v) || Array.isArray((v as { flows?: unknown } | null)?.flows)
    );
    {
      const obj =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as { flows?: unknown; tags?: unknown })
          : null;
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(obj?.flows)
          ? (obj!.flows as unknown[])
          : [];
      const seen = new Set<string>();
      const tags: FlowTag[] = [];
      for (const t of Array.isArray(obj?.tags) ? (obj!.tags as unknown[]) : []) {
        const tag = normalizeTag(t);
        if (!tag || seen.has(tag.id)) continue;
        seen.add(tag.id);
        tags.push(tag);
      }
      return {
        flows: list
          .map(normalizeFlow)
          .filter((f): f is FlowDef => Boolean(f)),
        tags,
      };
    }
  }

  async function saveFile(data: FileData): Promise<void> {
    await mkdir(getDir(), { recursive: true });
    await writeFileAtomic(
      filePath(),
      JSON.stringify({ flows: data.flows, tags: data.tags }, null, 2)
    );
  }

  async function loadAll(): Promise<FlowDef[]> {
    return (await loadFile()).flows;
  }

  /** Replace the flows and keep the saved tags as they are. */
  async function saveAll(flows: FlowDef[]): Promise<void> {
    const { tags } = await loadFile();
    await saveFile({ flows, tags });
  }

  const store = {
    list: loadAll,
    async get(id: string): Promise<FlowDef | null> {
      const all = await loadAll();
      return all.find((f) => f.id === id) ?? null;
    },
    async upsert(input: {
      id?: string;
      name: string;
      steps: FlowStep[];
      /** Pass to set/clear; omit to keep the existing folder. */
      folder?: string | null;
      /** Pass to set/clear; omit to keep the existing project dir. */
      projectDir?: string | null;
      /** Pass to replace the flow's tag ids; omit to keep them. */
      tags?: string[] | null;
    }): Promise<FlowDef> {
      const all = await loadAll();
      const now = new Date().toISOString();
      const existing = input.id
        ? all.find((f) => f.id === input.id)
        : undefined;
      let folder = existing?.folder;
      if ("folder" in input) {
        folder =
          typeof input.folder === "string" && input.folder.trim()
            ? input.folder.trim()
            : undefined;
      }
      let projectDir = existing?.projectDir;
      if ("projectDir" in input) {
        projectDir =
          typeof input.projectDir === "string" && input.projectDir.trim()
            ? input.projectDir.trim()
            : undefined;
      }
      const tags = "tags" in input ? normalizeTagIds(input.tags) : (existing?.tags ?? []);
      const flow: FlowDef = {
        id: existing?.id ?? input.id ?? newId(),
        name: input.name.trim() || "Untitled flow",
        steps: input.steps
          .map(normalizeStep)
          .filter((s): s is FlowStep => Boolean(s)),
        ...(tags.length ? { tags } : {}),
        ...(folder ? { folder } : {}),
        ...(projectDir ? { projectDir } : {}),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      const next = existing
        ? all.map((f) => (f.id === flow.id ? flow : f))
        : [...all, flow];
      await saveAll(next);
      return flow;
    },
    async listTags(): Promise<FlowTag[]> {
      return (await loadFile()).tags;
    },
    /** Create (no id) or rename / recolor a tag. Names are unique, ignoring case. */
    async saveTag(input: {
      id?: string;
      name: string;
      color?: string;
    }): Promise<FlowTag | { error: "name_required" | "name_taken" | "not_found" }> {
      const data = await loadFile();
      const name = normalizeTagName(input.name);
      if (!name) return { error: "name_required" };
      const existing = input.id ? data.tags.find((t) => t.id === input.id) : undefined;
      if (input.id && !existing) return { error: "not_found" };
      const clash = data.tags.find(
        (t) => t.id !== existing?.id && tagNameKey(t.name) === tagNameKey(name)
      );
      if (clash) return { error: "name_taken" };
      const tag: FlowTag = {
        id: existing?.id ?? newId(),
        name,
        color: input.color === undefined && existing ? existing.color : normalizeTagColor(input.color),
      };
      data.tags = existing
        ? data.tags.map((t) => (t.id === tag.id ? tag : t))
        : [...data.tags, tag];
      await saveFile(data);
      return tag;
    },
    /** Delete a tag and take it off every flow that had it. */
    async deleteTag(id: string): Promise<boolean> {
      const data = await loadFile();
      if (!data.tags.some((t) => t.id === id)) return false;
      data.tags = data.tags.filter((t) => t.id !== id);
      data.flows = data.flows.map((f) => {
        if (!f.tags?.includes(id)) return f;
        const { tags, ...rest } = f;
        const left = tags!.filter((x) => x !== id);
        return left.length ? { ...rest, tags: left } : rest;
      });
      await saveFile(data);
      return true;
    },
    /** Set one flow's tags without touching its name or steps. Unknown tag ids are dropped. */
    async setFlowTags(flowId: string, tagIds: unknown): Promise<FlowDef | null> {
      const data = await loadFile();
      const flow = data.flows.find((f) => f.id === flowId);
      if (!flow) return null;
      const known = new Set(data.tags.map((t) => t.id));
      const tags = normalizeTagIds(tagIds).filter((id) => known.has(id));
      const { tags: _old, ...rest } = flow;
      const next: FlowDef = { ...rest, ...(tags.length ? { tags } : {}) };
      data.flows = data.flows.map((f) => (f.id === flowId ? next : f));
      await saveFile(data);
      return next;
    },
    async remove(id: string): Promise<boolean> {
      const all = await loadAll();
      const next = all.filter((f) => f.id !== id);
      if (next.length === all.length) return false;
      await saveAll(next);
      return true;
    },
  };

  const locked = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    (...args: A): Promise<R> => withFileLock(`flows:${filePath()}`, () => fn(...args));

  return {
    ...store,
    upsert: locked(store.upsert),
    saveTag: locked(store.saveTag),
    deleteTag: locked(store.deleteTag),
    setFlowTags: locked(store.setFlowTags),
    remove: locked(store.remove),
  };
}

export type FlowsStore = ReturnType<typeof createFlowsStore>;
