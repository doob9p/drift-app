import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { watch, type FSWatcher } from "node:fs";
import path from "node:path";
import { app } from "electron";
import { newId, readJsonSafe, readTextSafe, withFileLock, writeFileAtomic } from "@drift/core";
import { searchNotes, type JournalSearchHit } from "./journal-search";

export type JournalNoteKind = "memo" | "summary";

export type JournalMeta = {
  id: string;
  title: string;
  /** Local calendar date YYYY-MM-DD */
  date: string;
  kind: JournalNoteKind;
  /** For summary notes: day or week rollup / selection. */
  range?: "day" | "week" | "selected";
  /** Optional sidebar folder. */
  folderId?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type JournalNote = {
  meta: JournalMeta;
  body: string;
};

export type JournalFolder = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

function journalRoot(): string {
  return path.join(app.getPath("userData"), "drift", "journal");
}

function noteDir(id: string): string {
  return path.join(journalRoot(), id);
}

function foldersFile(): string {
  return path.join(journalRoot(), "folders.json");
}

async function ensureRoot(): Promise<void> {
  await mkdir(journalRoot(), { recursive: true });
}

async function readJson<T>(file: string): Promise<T | null> {
  return (await readJsonSafe<T>(file)) ?? null;
}

async function writeText(file: string, content: string): Promise<void> {
  await writeFileAtomic(file, content);
}

async function readText(file: string): Promise<string> {
  return (await readTextSafe(file)) ?? "";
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

function safeNoteId(id: string): string | null {
  const t = id.trim();
  if (!t || t.includes("/") || t.includes("\\") || t.includes("..")) return null;
  return t;
}

export function resolveJournalMediaPath(
  noteId: string,
  relative: string
): string | null {
  const id = safeNoteId(noteId);
  if (!id) return null;
  const rel = relative.replace(/^\/+/, "").replace(/\\/g, "/");
  if (!rel.startsWith("media/") || rel.includes("..")) return null;
  const abs = path.resolve(noteDir(id), rel);
  const root = path.resolve(noteDir(id), "media");
  if (!abs.startsWith(root + path.sep) && abs !== root) return null;
  return abs;
}

export async function listJournalNotes(): Promise<JournalMeta[]> {
  await ensureRoot();
  const ids = await readdir(journalRoot()).catch(() => [] as string[]);
  const items: JournalMeta[] = [];
  for (const id of ids) {
    if (id.startsWith(".") || id === "folders.json") continue;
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

/** Title + body search across every memo, newest first. */
export async function searchJournalNotes(query: string): Promise<JournalSearchHit[]> {
  const metas = await listJournalNotes();
  const notes = await Promise.all(
    metas.map(async (m) => ({
      id: m.id,
      title: m.title,
      body: await readText(path.join(noteDir(m.id), "body.md")),
    }))
  );
  return searchNotes(notes, query);
}

export async function listJournalFolders(): Promise<JournalFolder[]> {
  await ensureRoot();
  const raw = await readJson<JournalFolder[]>(foldersFile());
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((f) => f && typeof f.id === "string" && typeof f.name === "string")
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function writeFolders(folders: JournalFolder[]): Promise<void> {
  await ensureRoot();
  await writeText(foldersFile(), JSON.stringify(folders, null, 2));
}

async function createJournalFolderNow(name: string): Promise<JournalFolder> {
  const trimmed = name.trim() || "Folder";
  const folders = await listJournalFolders();
  const now = new Date().toISOString();
  const folder: JournalFolder = {
    id: newId(),
    name: trimmed,
    createdAt: now,
    updatedAt: now,
  };
  folders.push(folder);
  await writeFolders(folders);
  return folder;
}

export async function createJournalFolder(name: string): Promise<JournalFolder> {
  return withFileLock("journal:folders", () => createJournalFolderNow(name));
}

async function renameJournalFolderNow(
  id: string,
  name: string
): Promise<JournalFolder | null> {
  const folders = await listJournalFolders();
  const hit = folders.find((f) => f.id === id);
  if (!hit) return null;
  hit.name = name.trim() || hit.name;
  hit.updatedAt = new Date().toISOString();
  await writeFolders(folders);
  return hit;
}

export async function renameJournalFolder(
  id: string,
  name: string
): Promise<JournalFolder | null> {
  return withFileLock("journal:folders", () => renameJournalFolderNow(id, name));
}

async function deleteJournalFolderNow(id: string): Promise<{ ok: true }> {
  const folders = (await listJournalFolders()).filter((f) => f.id !== id);
  await writeFolders(folders);
  const notes = await listJournalNotes();
  for (const meta of notes) {
    if (meta.folderId === id) {
      await saveJournalNote(meta.id, { folderId: null });
    }
  }
  return { ok: true };
}

export async function deleteJournalFolder(id: string): Promise<{ ok: true }> {
  return withFileLock("journal:folders", () => deleteJournalFolderNow(id));
}

export async function createJournalNote(input?: {
  title?: string;
  date?: string;
  kind?: JournalNoteKind;
  range?: "day" | "week" | "selected";
  folderId?: string | null;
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
          : input?.range === "selected"
            ? `Selection summary ${date}`
            : `Day summary ${date}`
        : defaultMemoTitle(date)),
    date,
    kind,
    range: kind === "summary" ? input?.range || "day" : undefined,
    folderId: input?.folderId ?? null,
    createdAt: now,
    updatedAt: now,
  };
  await writeText(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  await writeText(path.join(dir, "body.md"), input?.body ?? "");
  return { meta, body: input?.body ?? "" };
}

export async function getJournalNote(id: string): Promise<JournalNote | null> {
  const safe = safeNoteId(id);
  if (!safe) return null;
  const dir = noteDir(safe);
  const meta = await readJson<JournalMeta>(path.join(dir, "meta.json"));
  if (!meta) return null;
  return {
    meta,
    body: await readText(path.join(dir, "body.md")),
  };
}

async function saveJournalNoteNow(
  id: string,
  patch: {
    title?: string;
    date?: string;
    body?: string;
    folderId?: string | null;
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
  if ("folderId" in patch) {
    meta.folderId = patch.folderId ?? null;
  }
  if (patch.body != null) {
    await writeText(path.join(dir, "body.md"), patch.body);
  }
  await writeText(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  return getJournalNote(id);
}

export async function saveJournalNote(
  id: string,
  patch: Parameters<typeof saveJournalNoteNow>[1]
): Promise<JournalNote | null> {
  return withFileLock(`journal:note:${id}`, () => saveJournalNoteNow(id, patch));
}

export async function deleteJournalNote(id: string): Promise<{ ok: true }> {
  const safe = safeNoteId(id);
  if (safe) await rm(noteDir(safe), { recursive: true, force: true });
  return { ok: true };
}

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

export async function saveJournalAsset(
  noteId: string,
  input: { mime: string; dataBase64: string; name?: string }
): Promise<{ ok: true; relativePath: string } | { error: string }> {
  const safe = safeNoteId(noteId);
  if (!safe) return { error: "invalid_id" };
  const note = await getJournalNote(safe);
  if (!note) return { error: "not_found" };
  const mime = (input.mime || "image/png").toLowerCase();
  const ext = MIME_EXT[mime] || "bin";
  const mediaDir = path.join(noteDir(safe), "media");
  await mkdir(mediaDir, { recursive: true });
  const fileName = `${newId()}.${ext}`;
  const abs = path.join(mediaDir, fileName);
  try {
    await writeFile(abs, Buffer.from(input.dataBase64, "base64"));
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : String(err),
    };
  }
  return { ok: true, relativePath: `media/${fileName}` };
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

export async function listJournalNotesByIds(
  ids: string[]
): Promise<JournalNote[]> {
  const out: JournalNote[] = [];
  for (const id of ids) {
    const note = await getJournalNote(id);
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

/**
 * Watch the journal folder for changes made outside the app (e.g. the /daily
 * skill writing a new note straight to disk). Only meta.json / folders.json /
 * note-folder add-remove matter for the list; media and body edits are ignored.
 */
export async function watchJournal(onChange: () => void): Promise<() => void> {
  await ensureRoot();
  let timer: NodeJS.Timeout | null = null;
  let watcher: FSWatcher | null = null;
  try {
    watcher = watch(journalRoot(), { recursive: true }, (_event, filename) => {
      const name = filename ? String(filename) : "";
      if (name) {
        const parts = name.split(path.sep);
        const base = parts[parts.length - 1];
        const relevant =
          base === "meta.json" ||
          base === "folders.json" ||
          (parts.length === 1 && !base.startsWith("."));
        if (!relevant) return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        onChange();
      }, 300);
    });
    watcher.on("error", (err) => console.warn("[journal] watch error", err));
  } catch (err) {
    console.warn("[journal] watch failed", err);
  }
  return () => {
    if (timer) clearTimeout(timer);
    watcher?.close();
  };
}

export { journalRoot, noteDir };
