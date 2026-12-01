import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { app } from "electron";
import { newId } from "@drift/core";

export type JournalNoteKind = "memo" | "summary";

export type JournalMeta = {
  id: string;
  title: string;
  /** Local calendar date YYYY-MM-DD */
  date: string;
  kind: JournalNoteKind;
  /** For summary notes: day or week rollup. */
  range?: "day" | "week";
  createdAt: string;
  updatedAt: string;
};

export type JournalNote = {
  meta: JournalMeta;
  body: string;
};

function journalRoot(): string {
  return path.join(app.getPath("userData"), "drift", "journal");
}

function noteDir(id: string): string {
  return path.join(journalRoot(), id);
}

async function ensureRoot(): Promise<void> {
  await mkdir(journalRoot(), { recursive: true });
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function writeText(file: string, content: string): Promise<void> {
  await writeFile(file, content, "utf8");
}

async function readText(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch {
    return "";
  }
}

export function localDateKey(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Monday–Sunday local week containing `d`. */
export function localWeekRange(d = new Date()): {
  from: string;
  to: string;
} {
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diff);
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
  return { from: localDateKey(mon), to: localDateKey(sun) };
}

function defaultMemoTitle(date: string): string {
  return `Memo ${date}`;
}

export async function listJournalNotes(): Promise<JournalMeta[]> {
  await ensureRoot();
  const ids = await readdir(journalRoot()).catch(() => [] as string[]);
  const items: JournalMeta[] = [];
  for (const id of ids) {
    if (id.startsWith(".")) continue;
    const meta = await readJson<JournalMeta>(
      path.join(noteDir(id), "meta.json")
    );
    if (meta?.id && meta.date) items.push(meta);
  }
  items.sort((a, b) => {
    const byDate = b.date.localeCompare(a.date);
    if (byDate !== 0) return byDate;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
  return items;
}

export async function createJournalNote(input?: {
  title?: string;
  date?: string;
  kind?: JournalNoteKind;
  range?: "day" | "week";
  body?: string;
}): Promise<JournalNote> {
  await ensureRoot();
  const id = newId();
  const now = new Date().toISOString();
  const date = (input?.date || localDateKey()).trim() || localDateKey();
  const kind = input?.kind || "memo";
  const dir = noteDir(id);
  await mkdir(dir, { recursive: true });
  const meta: JournalMeta = {
    id,
    title:
      input?.title?.trim() ||
      (kind === "summary"
        ? input?.range === "week"
          ? `Week summary ${date}`
          : `Day summary ${date}`
        : defaultMemoTitle(date)),
    date,
    kind,
    range: kind === "summary" ? input?.range || "day" : undefined,
    createdAt: now,
    updatedAt: now,
  };
  await writeText(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  await writeText(path.join(dir, "body.md"), input?.body ?? "");
  return { meta, body: input?.body ?? "" };
}

export async function getJournalNote(id: string): Promise<JournalNote | null> {
  const dir = noteDir(id);
  const meta = await readJson<JournalMeta>(path.join(dir, "meta.json"));
  if (!meta) return null;
  return {
    meta,
    body: await readText(path.join(dir, "body.md")),
  };
}

export async function saveJournalNote(
  id: string,
  patch: {
    title?: string;
    date?: string;
    body?: string;
  }
): Promise<JournalNote | null> {
  const current = await getJournalNote(id);
  if (!current) return null;
  const dir = noteDir(id);
  const meta: JournalMeta = {
    ...current.meta,
    title: patch.title?.trim() || current.meta.title,
    date: patch.date?.trim() || current.meta.date,
    updatedAt: new Date().toISOString(),
  };
  if (patch.body != null) {
    await writeText(path.join(dir, "body.md"), patch.body);
  }
  await writeText(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  return getJournalNote(id);
}

export async function deleteJournalNote(id: string): Promise<{ ok: true }> {
  await rm(noteDir(id), { recursive: true, force: true });
  return { ok: true };
}

/** Memos (not summary notes) whose date is in [from, to] inclusive. */
export async function listJournalMemosInRange(
  from: string,
  to: string
): Promise<JournalNote[]> {
  const metas = await listJournalNotes();
  const out: JournalNote[] = [];
  for (const meta of metas) {
    if (meta.kind !== "memo") continue;
    if (meta.date < from || meta.date > to) continue;
    const note = await getJournalNote(meta.id);
    if (note) out.push(note);
  }
  return out;
}

/** Find an existing day/week summary note for the given anchor date. */
export async function findJournalSummary(opts: {
  date: string;
  range: "day" | "week";
}): Promise<JournalNote | null> {
  const metas = await listJournalNotes();
  const hit = metas.find(
    (m) =>
      m.kind === "summary" &&
      m.range === opts.range &&
      m.date === opts.date
  );
  if (!hit) return null;
  return getJournalNote(hit.id);
}

export async function upsertJournalSummary(opts: {
  date: string;
  range: "day" | "week";
  title: string;
  body: string;
}): Promise<JournalNote> {
  const existing = await findJournalSummary({
    date: opts.date,
    range: opts.range,
  });
  if (existing) {
    const saved = await saveJournalNote(existing.meta.id, {
      title: opts.title,
      body: opts.body,
    });
    return saved!;
  }
  return createJournalNote({
    title: opts.title,
    date: opts.date,
    kind: "summary",
    range: opts.range,
    body: opts.body,
  });
}
