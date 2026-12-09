/**
 * Pull requests for the Git drawer, read with the GitHub CLI (`gh`) the user
 * is already signed in to. Read-only; when gh is missing, signed out, or the
 * repo isn't on GitHub, the drawer simply shows no PR chips.
 */
import { execFile } from "node:child_process";
import { localShellEnv } from "@drift/host-local";

export type CiState = "pass" | "fail" | "pending" | "none";

export type BranchPr = {
  number: number;
  url: string;
  title: string;
  state: "open" | "merged" | "closed";
  draft: boolean;
  /** APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED, or "" */
  review: string;
  ci: CiState;
};

type RollupItem = { status?: string; conclusion?: string; state?: string };

const FAIL = new Set(["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
const PENDING = new Set(["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS", "WAITING", "REQUESTED"]);

/** One state for all of a PR's checks: any failure wins, then anything still running. */
export function ciState(rollup: RollupItem[] | null | undefined): CiState {
  if (!rollup?.length) return "none";
  let pending = false;
  for (const r of rollup) {
    const result = (r.conclusion || r.state || "").toUpperCase();
    if (FAIL.has(result)) return "fail";
    const status = (r.status || "").toUpperCase();
    if ((status && status !== "COMPLETED") || PENDING.has(result) || (!result && !status)) pending = true;
  }
  return pending ? "pending" : "pass";
}

type GhPr = {
  number: number;
  url: string;
  title: string;
  state: string;
  isDraft: boolean;
  headRefName: string;
  reviewDecision: string | null;
  statusCheckRollup: RollupItem[] | null;
  updatedAt: string;
};

/** Newest PR per head branch, an open one ahead of merged or closed ones. */
export function prsByBranch(list: GhPr[]): Record<string, BranchPr> {
  const rank = (s: string) => (s === "OPEN" ? 2 : s === "MERGED" ? 1 : 0);
  const best = new Map<string, GhPr>();
  for (const pr of list) {
    const cur = best.get(pr.headRefName);
    if (
      !cur ||
      rank(pr.state) > rank(cur.state) ||
      (rank(pr.state) === rank(cur.state) && pr.updatedAt > cur.updatedAt)
    ) {
      best.set(pr.headRefName, pr);
    }
  }
  const out: Record<string, BranchPr> = {};
  for (const [branch, pr] of best) {
    out[branch] = {
      number: pr.number,
      url: pr.url,
      title: pr.title,
      state: pr.state === "OPEN" ? "open" : pr.state === "MERGED" ? "merged" : "closed",
      draft: !!pr.isDraft,
      review: pr.reviewDecision ?? "",
      ci: pr.state === "OPEN" ? ciState(pr.statusCheckRollup) : "none",
    };
  }
  return out;
}

const TTL = 60_000;
const cache = new Map<string, { at: number; value: Record<string, BranchPr> | null; pending?: Promise<Record<string, BranchPr> | null> }>();

function gh(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "gh",
      args,
      { cwd, windowsHide: true, timeout: 15_000, maxBuffer: 8 * 1024 * 1024, env: { ...localShellEnv(), GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } },
      (err, out) => resolve(err ? null : String(out ?? ""))
    );
  });
}

/**
 * PRs keyed by head branch for the repo at `root`, cached for a minute so the
 * drawer's refreshes don't hit the GitHub API every time. null = unavailable.
 */
export async function readBranchPrs(root: string, opts: { force?: boolean } = {}): Promise<Record<string, BranchPr> | null> {
  const hit = cache.get(root);
  if (hit?.pending) return hit.pending;
  if (hit && !opts.force && Date.now() - hit.at < TTL) return hit.value;
  const pending = (async () => {
    const out = await gh(root, [
      "pr",
      "list",
      "--state",
      "all",
      "--limit",
      "60",
      "--json",
      "number,url,title,state,isDraft,headRefName,reviewDecision,statusCheckRollup,updatedAt",
    ]);
    let value: Record<string, BranchPr> | null = null;
    if (out != null) {
      try {
        value = prsByBranch(JSON.parse(out) as GhPr[]);
      } catch {
        value = null;
      }
    }
    cache.set(root, { at: Date.now(), value });
    return value;
  })();
  cache.set(root, { at: hit?.at ?? 0, value: hit?.value ?? null, pending });
  return pending;
}
