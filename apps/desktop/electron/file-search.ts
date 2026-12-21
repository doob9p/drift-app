/**
 * Files tab → "Search": find files by name or text inside a local folder.
 * Candidate files come from `git ls-files` (so .gitignore is honored) inside a
 * repo, or from a plain folder walk that skips the usual build/vendor folders.
 */
import { execFile } from "node:child_process";
import { open, readdir, stat } from "node:fs/promises";
import path from "node:path";

export type SearchMode = "content" | "name";

export type SearchInput = {
  root: string;
  query: string;
  mode: SearchMode;
  caseSensitive?: boolean;
  regex?: boolean;
  wholeWord?: boolean;
};

export type SearchHit = {
  /** Path relative to the searched folder, with `/` separators. */
  path: string;
  line?: number;
  column?: number;
  text?: string;
  /** Where the match starts inside `text`, and how long it is. */
  at?: number;
  len?: number;
};

export type SearchResult =
  | { hits: SearchHit[]; truncated: boolean }
  | { error: string };

export const MAX_HITS = 500;
export const MAX_QUERY = 300;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_FILES = 60_000;
const MAX_LINE_TEXT = 240;
const MAX_HITS_PER_FILE = 50;
const CONCURRENCY = 16;

/** Folders a plain walk never enters (inside a git repo .gitignore decides instead). */
const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  ".venv",
  "venv",
  "__pycache__",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  ".gradle",
  ".idea",
]);

/** Only git's own folder is always skipped; .gitignore decides the rest inside a repo. */
export function isExcluded(rel: string): boolean {
  return rel.split("/").some((p) => p === ".git");
}

/** Lockfiles, minified bundles and source maps drown out real hits in text search. */
export function isNoisy(rel: string): boolean {
  const base = rel.slice(rel.lastIndexOf("/") + 1);
  return (
    /^(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|Pipfile\.lock|Gemfile\.lock|composer\.lock|go\.sum)$/.test(base) ||
    /\.min\.(js|css)$/.test(base) ||
    /\.map$/.test(base)
  );
}

export function buildMatcher(
  query: string,
  opts: { regex?: boolean; caseSensitive?: boolean; wholeWord?: boolean }
): { re: RegExp } | { error: string } {
  const plain = opts.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const src = opts.wholeWord ? `\\b(?:${plain})\\b` : plain;
  try {
    const re = new RegExp(src, opts.caseSensitive ? "" : "i");
    // An expression that matches the empty string would hit every line.
    if (re.test("")) return { error: "Pattern matches everything" };
    return { re };
  } catch {
    return { error: "Invalid pattern" };
  }
}

/** A trimmed snippet around the first match, with where the match sits inside it. */
export function snippet(
  line: string,
  index: number,
  len: number
): { text: string; column: number; at: number; len: number } {
  const start = Math.max(0, index - 40);
  const body = line.slice(start, start + MAX_LINE_TEXT).replace(/\t/g, " ");
  const lead = body.length - body.trimStart().length;
  const prefix = start > 0 ? "…" : "";
  const cut = Math.min(lead, index - start);
  return {
    text: prefix + body.slice(cut),
    column: index + 1,
    at: prefix.length + (index - start - cut),
    len: Math.min(len, MAX_LINE_TEXT),
  };
}

/** Name search: basename hits first, then shorter paths. */
export function rankNames(files: string[], re: RegExp): string[] {
  const hits: { f: string; base: boolean }[] = [];
  for (const f of files) {
    if (!re.test(f)) continue;
    const base = f.slice(f.lastIndexOf("/") + 1);
    hits.push({ f, base: re.test(base) });
  }
  hits.sort((a, b) => Number(b.base) - Number(a.base) || a.f.length - b.f.length || a.f.localeCompare(b.f));
  return hits.map((h) => h.f);
}

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", cwd, ...args],
      { windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
      (err, out) => resolve(err ? null : String(out ?? ""))
    );
  });
}

async function walk(root: string, stop: () => boolean): Promise<string[]> {
  const out: string[] = [];
  const queue: string[] = [""];
  while (queue.length && out.length < MAX_FILES && !stop()) {
    const rel = queue.shift()!;
    let entries;
    try {
      entries = await readdir(path.join(root, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) queue.push(child);
      } else if (e.isFile()) {
        out.push(child);
      }
    }
  }
  return out;
}

export async function listCandidates(root: string, stop: () => boolean): Promise<string[]> {
  const listed = await git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  const files = listed != null ? listed.split("\0").filter(Boolean) : await walk(root, stop);
  return [...new Set(files)].filter((f) => !isExcluded(f)).slice(0, MAX_FILES);
}

async function readText(file: string): Promise<string | null> {
  let handle;
  try {
    const st = await stat(file);
    if (!st.isFile() || st.size > MAX_FILE_BYTES) return null;
    handle = await open(file, "r");
    const buf = Buffer.alloc(st.size);
    const { bytesRead } = await handle.read(buf, 0, st.size, 0);
    const head = buf.subarray(0, Math.min(bytesRead, 8192));
    if (head.includes(0)) return null;
    return buf.subarray(0, bytesRead).toString("utf8");
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export function searchText(rel: string, text: string, re: RegExp): SearchHit[] {
  const hits: SearchHit[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length && hits.length < MAX_HITS_PER_FILE; i++) {
    const line = lines[i];
    const m = re.exec(line.length > 4000 ? line.slice(0, 4000) : line);
    if (!m) continue;
    const s = snippet(line, m.index, m[0].length);
    hits.push({ path: rel, line: i + 1, column: s.column, text: s.text, at: s.at, len: s.len });
  }
  return hits;
}

export async function searchFiles(input: SearchInput, stop: () => boolean = () => false): Promise<SearchResult> {
  const root = typeof input.root === "string" ? input.root : "";
  const query = typeof input.query === "string" ? input.query.trim() : "";
  if (!root || !path.isAbsolute(root)) return { error: "Folder is required" };
  if (!query) return { hits: [], truncated: false };
  if (query.length > MAX_QUERY) return { error: "Query is too long" };
  const m = buildMatcher(query, input);
  if ("error" in m) return m;
  const re = m.re;
  try {
    if (!(await stat(root)).isDirectory()) return { error: "Folder is required" };
  } catch {
    return { error: "Folder is required" };
  }

  const files = await listCandidates(root, stop);
  if (stop()) return { hits: [], truncated: false };

  if (input.mode === "name") {
    const ranked = rankNames(files, re);
    return {
      hits: ranked.slice(0, MAX_HITS).map((p) => ({ path: p })),
      truncated: ranked.length > MAX_HITS,
    };
  }

  const hits: SearchHit[] = [];
  const textFiles = files.filter((f) => !isNoisy(f));
  let truncated = false;
  let next = 0;
  async function worker(): Promise<void> {
    while (!stop() && !truncated) {
      const i = next++;
      if (i >= textFiles.length) return;
      const text = await readText(path.join(root, textFiles[i]));
      if (text == null) continue;
      for (const h of searchText(textFiles[i], text, re)) {
        if (hits.length >= MAX_HITS) {
          truncated = true;
          return;
        }
        hits.push(h);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (stop()) return { hits: [], truncated: false };
  // Workers finish in any order: show files alphabetically and lines top to bottom.
  hits.sort((a, b) => a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0));
  return { hits, truncated };
}
