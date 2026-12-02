import { existsSync, readdirSync } from "node:fs";
import {
  cp,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import { journalRoot } from "./journal.js";

export type JournalBackupCandidate = {
  id: string;
  label: string;
  /** Parent cloud/home folder that exists. */
  root: string;
  /** Suggested Drift Backups folder under root. */
  path: string;
};

export type JournalBackupManifest = {
  version: 1;
  kind: "drift-journal";
  exportedAt: string;
  appVersion: string;
};

export type JournalBackupEntry = {
  id: string;
  path: string;
  exportedAt: string;
  appVersion?: string;
};

const KEEP_DEFAULT = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

function stampForName(d = new Date()): string {
  return d.toISOString().replace(/[:.]/g, "-");
}

function snapshotDirName(exportedAt = new Date()): string {
  return `drift-journal-${stampForName(exportedAt)}`;
}

export function detectJournalBackupCandidates(): JournalBackupCandidate[] {
  const home = app.getPath("home") || os.homedir();
  const out: JournalBackupCandidate[] = [];

  const push = (id: string, label: string, root: string) => {
    if (!root || !existsSync(root)) return;
    out.push({
      id,
      label,
      root,
      path: path.join(root, "Drift Backups"),
    });
  };

  push(
    "icloud",
    "iCloud Drive",
    path.join(home, "Library", "Mobile Documents", "com~apple~CloudDocs")
  );

  const cloudStorage = path.join(home, "Library", "CloudStorage");
  if (existsSync(cloudStorage)) {
    try {
      const entries = readdirSync(cloudStorage);
      for (const name of entries) {
        const full = path.join(cloudStorage, name);
        if (!existsSync(full)) continue;
        if (/^GoogleDrive/i.test(name)) {
          push(`gdrive:${name}`, "Google Drive", full);
        } else if (/^OneDrive/i.test(name)) {
          push(`onedrive:${name}`, "OneDrive", full);
        }
      }
    } catch {
      /* ignore */
    }
  }

  push("dropbox", "Dropbox", path.join(home, "Dropbox"));
  push(
    "documents",
    "Documents",
    path.join(home, "Documents")
  );

  return out;
}

export async function listJournalBackups(
  backupRoot: string
): Promise<JournalBackupEntry[]> {
  if (!backupRoot || !existsSync(backupRoot)) return [];
  const names = await readdir(backupRoot).catch(() => [] as string[]);
  const entries: JournalBackupEntry[] = [];
  for (const name of names) {
    if (!name.startsWith("drift-journal-")) continue;
    const dir = path.join(backupRoot, name);
    const st = await stat(dir).catch(() => null);
    if (!st?.isDirectory()) continue;
    let exportedAt = "";
    let appVersion: string | undefined;
    try {
      const raw = await readFile(path.join(dir, "manifest.json"), "utf8");
      const man = JSON.parse(raw) as Partial<JournalBackupManifest>;
      if (man.kind === "drift-journal" && typeof man.exportedAt === "string") {
        exportedAt = man.exportedAt;
        appVersion =
          typeof man.appVersion === "string" ? man.appVersion : undefined;
      }
    } catch {
      /* fall through */
    }
    if (!exportedAt) {
      exportedAt = st.mtime.toISOString();
    }
    entries.push({ id: name, path: dir, exportedAt, appVersion });
  }
  entries.sort((a, b) => b.exportedAt.localeCompare(a.exportedAt));
  return entries;
}

async function pruneJournalBackups(
  backupRoot: string,
  keep = KEEP_DEFAULT
): Promise<void> {
  const entries = await listJournalBackups(backupRoot);
  for (const old of entries.slice(Math.max(1, keep))) {
    await rm(old.path, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function createJournalBackup(opts: {
  backupRoot: string;
  keep?: number;
}): Promise<
  | { ok: true; path: string; exportedAt: string }
  | { error: string }
> {
  const backupRoot = opts.backupRoot?.trim();
  if (!backupRoot) return { error: "no_path" };
  const src = journalRoot();
  if (!existsSync(src)) {
    await mkdir(src, { recursive: true });
  }

  try {
    await mkdir(backupRoot, { recursive: true });
  } catch {
    return { error: "path_unwritable" };
  }
  if (!existsSync(backupRoot)) return { error: "path_missing" };

  const exportedAt = new Date().toISOString();
  const dest = path.join(backupRoot, snapshotDirName(new Date(exportedAt)));
  const journalDest = path.join(dest, "journal");

  try {
    await mkdir(dest, { recursive: true });
    await cp(src, journalDest, { recursive: true, force: true });
    const manifest: JournalBackupManifest = {
      version: 1,
      kind: "drift-journal",
      exportedAt,
      appVersion: app.getVersion(),
    };
    await writeFile(
      path.join(dest, "manifest.json"),
      JSON.stringify(manifest, null, 2),
      "utf8"
    );
    await pruneJournalBackups(backupRoot, opts.keep ?? KEEP_DEFAULT);
    return { ok: true, path: dest, exportedAt };
  } catch (err) {
    await rm(dest, { recursive: true, force: true }).catch(() => undefined);
    return {
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function restoreJournalBackup(opts: {
  snapshotPath: string;
  backupRoot?: string | null;
}): Promise<{ ok: true } | { error: string }> {
  const snap = opts.snapshotPath?.trim();
  if (!snap || !existsSync(snap)) return { error: "not_found" };
  const journalSrc = path.join(snap, "journal");
  if (!existsSync(journalSrc)) return { error: "invalid_backup" };

  const dest = journalRoot();
  // Safety snapshot of current state into the same backup root when possible.
  if (opts.backupRoot && existsSync(opts.backupRoot)) {
    await createJournalBackup({ backupRoot: opts.backupRoot });
  }

  const tmp = `${dest}.restoring-${Date.now()}`;
  try {
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    await cp(journalSrc, tmp, { recursive: true, force: true });
    await rm(dest, { recursive: true, force: true }).catch(() => undefined);
    await cp(tmp, dest, { recursive: true, force: true });
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    return { ok: true };
  } catch (err) {
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    return {
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Delete one snapshot. Only direct children of the backup root named drift-journal-* are removable. */
export async function deleteJournalBackup(opts: {
  snapshotPath: string;
  backupRoot?: string | null;
}): Promise<{ ok: true } | { error: string }> {
  const snap = path.resolve(opts.snapshotPath?.trim() || "");
  const root = opts.backupRoot?.trim() ? path.resolve(opts.backupRoot.trim()) : "";
  if (!snap || !root) return { error: "not_found" };
  if (
    path.dirname(snap) !== root ||
    !path.basename(snap).startsWith("drift-journal-")
  ) {
    return { error: "invalid_backup" };
  }
  if (!existsSync(snap)) return { error: "not_found" };
  try {
    await rm(snap, { recursive: true, force: true });
    return { ok: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export function shouldRunScheduledJournalBackup(lastAt: string | null | undefined): boolean {
  if (!lastAt) return true;
  const t = Date.parse(lastAt);
  if (!Number.isFinite(t)) return true;
  return Date.now() - t >= DAY_MS;
}
