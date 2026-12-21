/**
 * Working-tree changes for the Files tab's "Changes" view: what is staged and
 * what is not, stage/unstage, commit, and an AI-written commit message.
 */
import { execFile } from "node:child_process";
import path from "node:path";
import { runClaudePrint } from "./claude-print";

export type ChangeSide = { status: string; add: number; del: number; binary: boolean };

export type ChangeFile = {
  path: string;
  /** Previous path for a rename. */
  oldPath?: string;
  /** Set when the file has changes in the index. */
  staged?: ChangeSide;
  /** Set when the file differs in the working tree (or is untracked). */
  unstaged?: ChangeSide;
};

export type GitChanges =
  | { repo: false }
  | { repo: true; root: string; branch: string | null; files: ChangeFile[] };

type Raw = { x: string; y: string; path: string; oldPath?: string };

const DIFF_MAX_BYTES = 256 * 1024;
const PROMPT_DIFF_BYTES = 24 * 1024;

function git(cwd: string, args: string[], maxBuffer = 16 * 1024 * 1024, input?: string): Promise<string | null> {
  return new Promise((resolve) => {
    const child = execFile("git", ["-C", cwd, ...args], { windowsHide: true, maxBuffer }, (err, out) =>
      resolve(err ? null : String(out ?? ""))
    );
    if (input != null) child.stdin?.end(input);
  });
}

/** `git status --porcelain=v1 -z` → one record per path. A rename carries its old path as the next field. */
export function parsePorcelain(out: string): Raw[] {
  const parts = out.split("\0");
  const files: Raw[] = [];
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (rec.length < 4) continue;
    const x = rec[0];
    const y = rec[1];
    const file = rec.slice(3);
    if (x === "R" || x === "C") {
      files.push({ x, y, path: file, oldPath: parts[++i] || undefined });
    } else {
      files.push({ x, y, path: file });
    }
  }
  return files;
}

/** `git diff --numstat -z`: path → counts. Renames appear as `add\tdel\t\0old\0new\0`. */
export function parseNumstat(out: string): Map<string, { add: number; del: number; binary: boolean }> {
  const map = new Map<string, { add: number; del: number; binary: boolean }>();
  const parts = out.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (!rec) continue;
    const m = rec.match(/^(\d+|-)\t(\d+|-)\t(.*)$/);
    if (!m) continue;
    const binary = m[1] === "-";
    let file = m[3];
    if (!file) {
      i += 1; // old path
      file = parts[++i] ?? "";
    }
    if (file) map.set(file, { add: binary ? 0 : Number(m[1]), del: binary ? 0 : Number(m[2]), binary });
  }
  return map;
}

export function buildChanges(
  raw: Raw[],
  staged: Map<string, { add: number; del: number; binary: boolean }>,
  unstaged: Map<string, { add: number; del: number; binary: boolean }>
): ChangeFile[] {
  const none = { add: 0, del: 0, binary: false };
  return raw
    .map((r): ChangeFile => {
      const f: ChangeFile = { path: r.path };
      if (r.oldPath) f.oldPath = r.oldPath;
      if (r.x === "?" && r.y === "?") {
        f.unstaged = { status: "U", ...none };
        return f;
      }
      if (r.x === "!" ) return f;
      if (r.x !== " " && r.x !== "?") f.staged = { status: r.x, ...(staged.get(r.path) ?? none) };
      if (r.y !== " " && r.y !== "?") f.unstaged = { status: r.y, ...(unstaged.get(r.path) ?? none) };
      return f;
    })
    .filter((f) => f.staged || f.unstaged)
    .sort((a, b) => a.path.localeCompare(b.path));
}

export async function readChanges(cwd: string): Promise<GitChanges> {
  const root = (await git(cwd, ["rev-parse", "--show-toplevel"]))?.trim();
  if (!root) return { repo: false };
  const [status, cached, work, branch] = await Promise.all([
    git(root, ["status", "--porcelain=v1", "-z", "-unormal"]),
    git(root, ["diff", "--cached", "--numstat", "-z", "-M"]),
    git(root, ["diff", "--numstat", "-z"]),
    git(root, ["symbolic-ref", "--short", "-q", "HEAD"]),
  ]);
  if (status == null) return { repo: false };
  return {
    repo: true,
    root,
    branch: branch?.trim() || null,
    files: buildChanges(parsePorcelain(status), parseNumstat(cached ?? ""), parseNumstat(work ?? "")),
  };
}

/** Repo-relative, no escapes, never an option. */
export function safePaths(paths: unknown): string[] | null {
  if (!Array.isArray(paths) || !paths.length) return null;
  const out: string[] = [];
  for (const p of paths) {
    if (typeof p !== "string" || !p || p.includes("\0")) return null;
    const norm = path.posix.normalize(p.replace(/\\/g, "/"));
    if (norm.startsWith("../") || norm === ".." || norm.startsWith("/") || /^[A-Za-z]:/.test(norm)) return null;
    out.push(norm);
  }
  return out;
}

type Result = { ok: true } | { error: string };

export async function stagePaths(repo: string, paths: string[]): Promise<Result> {
  const out = await git(repo, ["add", "-A", "--", ...paths]);
  return out == null ? { error: "Could not stage" } : { ok: true };
}

export async function unstagePaths(repo: string, paths: string[]): Promise<Result> {
  const hasHead = (await git(repo, ["rev-parse", "--verify", "-q", "HEAD"])) != null;
  const out = hasHead
    ? await git(repo, ["reset", "-q", "HEAD", "--", ...paths])
    : await git(repo, ["rm", "-r", "--cached", "-q", "--", ...paths]);
  return out == null ? { error: "Could not unstage" } : { ok: true };
}

export function commitMessageOk(message: unknown): message is string {
  return typeof message === "string" && message.trim().length > 0 && message.length <= 20_000;
}

export async function commitStaged(repo: string, message: string): Promise<{ ok: true; hash: string } | { error: string }> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", repo, "commit", "-F", "-"],
      { windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      async (err, _out, stderr) => {
        if (err) {
          const text = String(stderr || err.message || "").trim();
          resolve({ error: text.split("\n").slice(-6).join("\n") || "Commit failed" });
          return;
        }
        const hash = (await git(repo, ["rev-parse", "--short", "HEAD"]))?.trim() ?? "";
        resolve({ ok: true, hash });
      }
    ).stdin?.end(message.trim() + "\n");
  });
}

/** Diff of one file, staged or working tree. Untracked files are shown as all-added. */
export async function readChangeDiff(
  repo: string,
  filePath: string,
  side: "staged" | "unstaged",
  untracked: boolean
): Promise<{ diff: string; truncated: boolean } | { error: string }> {
  const args =
    side === "staged"
      ? ["diff", "--cached", "--no-color", "-M", "-U3", "--", filePath]
      : untracked
        ? ["diff", "--no-color", "--no-index", "-U3", "--", process.platform === "win32" ? "NUL" : "/dev/null", filePath]
        : ["diff", "--no-color", "-U3", "--", filePath];
  // `--no-index` exits 1 when files differ, which execFile reports as an error.
  const out = untracked && side === "unstaged" ? await gitAllowDiffExit(repo, args) : await git(repo, args, 8 * 1024 * 1024);
  if (out == null) return { error: "Could not read the diff" };
  const truncated = out.length > DIFF_MAX_BYTES;
  return { diff: truncated ? out.slice(0, DIFF_MAX_BYTES) : out, truncated };
}

function gitAllowDiffExit(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", ["-C", cwd, ...args], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
      const code = (err as { code?: unknown } | null)?.code;
      resolve(!err || code === 1 ? String(out ?? "") : null);
    });
  });
}

export function messagePrompt(stat: string, diff: string, recent: string): string {
  return [
    "Write a git commit message for the staged changes below.",
    "Match the style of the recent commit subjects. Subject line under 72 characters, imperative mood, no trailing period.",
    "Add a short body (1-3 lines) only if the change needs explanation. Output the message only, no quotes, no code fences, no commentary.",
    "",
    "Recent commit subjects:",
    recent.trim() || "(none)",
    "",
    "Staged files:",
    stat.trim(),
    "",
    "Diff (may be truncated):",
    diff,
  ].join("\n");
}

export function cleanMessage(text: string): string {
  return text
    .replace(/^```[a-z]*\n?/i, "")
    .replace(/\n?```\s*$/, "")
    .trim();
}

export async function generateMessage(repo: string): Promise<{ message: string } | { error: string }> {
  const [stat, diff, recent] = await Promise.all([
    git(repo, ["diff", "--cached", "--stat", "--no-color"]),
    git(repo, ["diff", "--cached", "--no-color", "-U2"], 8 * 1024 * 1024),
    git(repo, ["log", "-n8", "--format=%s"]),
  ]);
  if (!stat?.trim()) return { error: "no_staged" };
  const body = (diff ?? "").slice(0, PROMPT_DIFF_BYTES);
  const res = await runClaudePrint({ prompt: messagePrompt(stat, body, recent ?? ""), cwd: repo, timeoutMs: 90_000 });
  if (!res.ok) return { error: res.error };
  const message = cleanMessage(res.text);
  return message ? { message } : { error: "empty" };
}
