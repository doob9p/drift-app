/**
 * Read-only commit graph for the Git drawer: commits (newest first, in an
 * order that keeps children above parents), refs on each, which commits a
 * Claude co-authored, and each worktree's branch and uncommitted changes.
 */
import { execFile } from "node:child_process";
import path from "node:path";
import { parseStatusV2 } from "./claude-projects";

export type GraphScope = "main" | "all";

export type GraphCommit = {
  hash: string;
  parents: string[];
  /** Committer time, ms since epoch (when it landed on the branch, not when it was first written). */
  at: number;
  author: string;
  subject: string;
  /** `git log %D` decorations, e.g. "HEAD -> main", "origin/main", "tag: v1.0". */
  refs: string[];
  /** A Co-Authored-By trailer names Claude. */
  claude: boolean;
};

export type GraphWorktree = {
  path: string;
  /** null when HEAD is detached. */
  branch: string | null;
  head: string;
  changes: number;
  main: boolean;
};

export type GitGraph = {
  root: string;
  defaultBranch: string | null;
  remotes: string[];
  worktrees: GraphWorktree[];
  commits: GraphCommit[];
  /** More commits exist past `limit`. */
  truncated: boolean;
};

const RS = "\x1e";
const US = "\x1f";
const TRAILER_SEP = "\x1d";

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", cwd, ...args],
      { windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
      (err, out) => resolve(err ? null : String(out ?? ""))
    );
  });
}

export function parseWorktreeList(out: string): Array<{ path: string; head: string; branch: string | null }> {
  const list: Array<{ path: string; head: string; branch: string | null }> = [];
  for (const block of out.split(/\r?\n\r?\n/)) {
    const wt = block.match(/^worktree (.+)$/m)?.[1];
    const head = block.match(/^HEAD ([0-9a-f]+)$/m)?.[1];
    if (!wt || !head) continue;
    list.push({
      path: path.resolve(wt),
      head,
      branch: block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? null,
    });
  }
  return list;
}

const CLAUDE_TRAILER = /claude|anthropic\.com/i;

export function parseLog(out: string): GraphCommit[] {
  const commits: GraphCommit[] = [];
  for (const rec of out.split(RS)) {
    if (!rec.trim()) continue;
    const [hash, parents, at, author, subject, refs, trailers] = rec.replace(/\n+$/, "").split(US);
    if (!hash || !/^[0-9a-f]{7,64}$/.test(hash)) continue;
    commits.push({
      hash,
      parents: parents ? parents.split(" ").filter(Boolean) : [],
      at: Number(at) * 1000,
      author: author ?? "",
      subject: subject ?? "",
      refs: refs ? refs.split(", ").map((r) => r.trim()).filter(Boolean) : [],
      claude: (trailers ?? "").split(TRAILER_SEP).some((v) => CLAUDE_TRAILER.test(v)),
    });
  }
  return commits;
}

async function defaultBranchOf(root: string, locals: Set<string>): Promise<string | null> {
  const sym = (await git(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]))?.trim();
  if (sym) {
    const name = sym.replace(/^origin\//, "");
    if (name) return name;
  }
  for (const name of ["main", "master", "develop"]) if (locals.has(name)) return name;
  return null;
}

export async function readGitGraph(
  repo: string,
  scope: GraphScope = "main",
  limit = 400
): Promise<GitGraph | { error: string }> {
  const cwd = path.resolve(repo);
  const common = (await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]))?.trim();
  if (!common) return { error: "Not a git repository" };
  const root = path.basename(common) === ".git" ? path.dirname(common) : cwd;

  const [wtOut, refsOut, remotesOut] = await Promise.all([
    git(root, ["worktree", "list", "--porcelain"]),
    git(root, ["for-each-ref", "--format=%(refname)%09%(upstream)", "refs/heads", "refs/remotes"]),
    git(root, ["remote"]),
  ]);

  const locals = new Set<string>();
  const known = new Set<string>();
  const upstreamOf = new Map<string, string>();
  for (const line of (refsOut ?? "").split("\n")) {
    const [ref, up] = line.split("\t");
    if (!ref) continue;
    known.add(ref);
    if (ref.startsWith("refs/heads/")) {
      const name = ref.slice("refs/heads/".length);
      locals.add(name);
      if (up) upstreamOf.set(name, up);
    }
  }
  const remotes = (remotesOut ?? "").split("\n").map((s) => s.trim()).filter(Boolean);

  const wtList = wtOut ? parseWorktreeList(wtOut) : [];
  const worktrees: GraphWorktree[] = await Promise.all(
    wtList.map(async (w, i) => {
      const st = await git(w.path, ["status", "--porcelain=v2"]);
      return {
        ...w,
        changes: st == null ? 0 : parseStatusV2(st).changes,
        main: i === 0,
      };
    })
  );

  const defaultBranch = await defaultBranchOf(root, locals);

  // Which tips the graph starts from.
  const tips: string[] = [];
  if (scope === "all") {
    tips.push("--branches", "--remotes", "--tags");
  } else {
    const add = (ref: string | undefined) => {
      if (ref && known.has(ref) && !tips.includes(ref)) tips.push(ref);
    };
    const addBranch = (name: string | null | undefined) => {
      if (!name) return;
      add(`refs/heads/${name}`);
      add(upstreamOf.get(name));
    };
    addBranch(defaultBranch);
    if (defaultBranch) add(`refs/remotes/origin/${defaultBranch}`);
    for (const w of worktrees) addBranch(w.branch);
  }
  // Detached worktrees (and HEAD) by commit id.
  for (const w of worktrees) if (!tips.includes(w.head)) tips.push(w.head);

  const out = await git(root, [
    "log",
    "--date-order",
    `-n${limit + 1}`,
    `--format=${RS}%H${US}%P${US}%ct${US}%an${US}%s${US}%D${US}%(trailers:key=Co-authored-by,valueonly,separator=%x1d)`,
    ...tips,
    "--",
  ]);
  if (out == null) return { error: "Could not read the commit log" };
  const commits = parseLog(out);
  const truncated = commits.length > limit;
  if (truncated) commits.length = limit;

  return { root, defaultBranch, remotes, worktrees, commits, truncated };
}

export type GitPeek = {
  branch: string | null;
  upstream: string | null;
  commits: Array<{ hash: string; at: number; subject: string; claude: boolean }>;
};

/** The few newest commits of the branch checked out at `cwd`, for the card's branch popover. */
export async function readGitPeek(cwd: string, limit = 3): Promise<GitPeek> {
  const [branch, upstream, log] = await Promise.all([
    git(cwd, ["symbolic-ref", "--short", "-q", "HEAD"]),
    git(cwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]),
    git(cwd, [
      "log",
      `-n${limit}`,
      `--format=${RS}%h${US}%ct${US}%s${US}%(trailers:key=Co-authored-by,valueonly,separator=%x1d)`,
      "HEAD",
    ]),
  ]);
  const commits = (log ?? "")
    .split(RS)
    .filter((r) => r.trim())
    .map((r) => {
      const [hash, ct, subject, trailers] = r.split(US);
      return {
        hash: hash.trim(),
        at: Number(ct) * 1000,
        subject: subject ?? "",
        claude: /claude/i.test(trailers ?? ""),
      };
    });
  return { branch: branch?.trim() || null, upstream: upstream?.trim() || null, commits };
}
