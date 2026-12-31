/**
 * Folder browsing for the phone: only folders under the home folder, never
 * hidden ones (~/.ssh, ~/.claude, …) or ~/Library.
 */
import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { RemoteListing } from "../../src/shared/remote-core";

const MAX_DIRS = 500;

const allowed = (parts: string[]) =>
  !parts.some((p) => p.startsWith(".")) && parts[0]?.toLowerCase() !== "library";

/** `rel` is "/"-separated, "" for home. null: not a folder a phone may see. */
export async function resolveInHome(home: string, rel: string): Promise<{ dir: string; path: string } | null> {
  try {
    const root = await realpath(home);
    // Links are followed first, so one cannot lead outside or into a hidden folder.
    const dir = await realpath(path.resolve(root, rel));
    const inside = path.relative(root, dir);
    const parts = inside ? inside.split(path.sep) : [];
    if (path.isAbsolute(inside) || !allowed(parts) || !(await stat(dir)).isDirectory()) return null;
    return { dir, path: parts.join("/") };
  } catch {
    return null;
  }
}

/** The subfolders of `rel`. null also when macOS refuses to list it. */
export async function browseHome(home: string, rel: string): Promise<RemoteListing | null> {
  const at = await resolveInHome(home, rel);
  if (!at) return null;
  try {
    const entries = await readdir(at.dir, { withFileTypes: true });
    const names = await Promise.all(
      entries.map(async (e) => {
        if (!e.isDirectory() && !e.isSymbolicLink()) return null;
        const child = at.path ? `${at.path}/${e.name}` : e.name;
        if (!allowed(child.split("/"))) return null;
        // A link is listed only if opening it would work.
        return e.isDirectory() || (await resolveInHome(home, child)) ? e.name : null;
      })
    );
    const dirs = names.filter((n) => n !== null).sort((a, b) => a.localeCompare(b));
    return { path: at.path, dirs: dirs.slice(0, MAX_DIRS) };
  } catch {
    return null;
  }
}
