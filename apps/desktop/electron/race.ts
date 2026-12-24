/**
 * Race (same task, several agents, one worktree each): find the commit the
 * worktrees start from, and adopt one racer's result into the original folder
 * as uncommitted changes. Nothing is committed, and no worktree or branch is
 * removed here.
 */
import type { BrowserWindow, IpcMain } from "electron";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { resolveGitRoot } from "./claude-projects";

type GitResult = { ok: true; out: string } | { ok: false; err: string };

function git(cwd: string, args: string[], input?: string): Promise<GitResult> {
  return new Promise((resolve) => {
    const child = execFile(
      "git",
      ["-C", cwd, ...args],
      { windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) resolve({ ok: false, err: String(stderr || err.message).trim() });
        else resolve({ ok: true, out: String(stdout) });
      }
    );
    if (input !== undefined) child.stdin?.end(input);
  });
}

const SHA_RE = /^[0-9a-f]{40,64}$/i;

/** Repo root and HEAD commit of a card's folder. */
export async function raceBase(
  cwd: string
): Promise<{ root: string; head: string } | { error: string }> {
  if (!cwd || !existsSync(cwd)) return { error: "not_found" };
  const root = await resolveGitRoot(cwd);
  if (!root) return { error: "not_repo" };
  const head = await git(root, ["rev-parse", "HEAD"]);
  if (!head.ok || !SHA_RE.test(head.out.trim())) return { error: "no_commits" };
  return { root, head: head.out.trim() };
}

/**
 * Everything the racer changed since `base` (commits, edits, new files) as a
 * binary patch. Stages the worktree's files to include untracked ones; that
 * index belongs to the race worktree only.
 */
export async function racePatch(
  worktree: string,
  base: string
): Promise<{ patch: string; stat: string } | { error: string }> {
  if (!SHA_RE.test(base)) return { error: "bad_base" };
  if (!existsSync(worktree)) return { error: "worktree_missing" };
  const add = await git(worktree, ["add", "-A"]);
  if (!add.ok) return { error: add.err };
  const patch = await git(worktree, ["diff", "--cached", "--binary", base]);
  if (!patch.ok) return { error: patch.err };
  if (!patch.out.trim()) return { error: "empty" };
  const stat = await git(worktree, ["diff", "--cached", "--stat", base]);
  return { patch: patch.out, stat: stat.ok ? stat.out.trim() : "" };
}

/** Apply a racer's patch to the target folder's working tree (not the index). */
export async function applyRacePatch(
  target: string,
  patch: string
): Promise<{ ok: true } | { error: string }> {
  const root = await resolveGitRoot(target);
  if (!root) return { error: "not_repo" };
  const check = await git(root, ["apply", "--check", "--whitespace=nowarn", "-"], patch);
  if (!check.ok) return { error: check.err || "conflict" };
  const r = await git(root, ["apply", "--whitespace=nowarn", "-"], patch);
  return r.ok ? { ok: true } : { error: r.err || "apply failed" };
}

export function registerRaceIpc(
  ipc: IpcMain,
  deps: {
    getWindow: () => BrowserWindow | null;
    locale: () => "ko" | "en";
    showMessageBox: (
      win: BrowserWindow,
      opts: Electron.MessageBoxOptions
    ) => Promise<Electron.MessageBoxReturnValue>;
  }
): void {
  ipc.handle("race:base", (_e, payload: { cwd?: string }) =>
    raceBase(typeof payload?.cwd === "string" ? payload.cwd.trim() : "")
  );

  ipc.handle(
    "race:adopt",
    async (
      _e,
      payload: { worktree?: string; target?: string; base?: string; label?: string }
    ): Promise<{ ok: true } | { error: string }> => {
      const worktree = typeof payload?.worktree === "string" ? payload.worktree : "";
      const target = typeof payload?.target === "string" ? payload.target : "";
      const base = typeof payload?.base === "string" ? payload.base : "";
      if (!worktree || !target) return { error: "missing" };
      const p = await racePatch(worktree, base);
      if ("error" in p) return p;
      const win = deps.getWindow();
      if (!win || win.isDestroyed()) return { error: "no_window" };
      const ko = deps.locale() === "ko";
      const label = (payload?.label || "").slice(0, 40);
      const { response } = await deps.showMessageBox(win, {
        type: "question",
        buttons: ko ? ["적용", "취소"] : ["Apply", "Cancel"],
        defaultId: 0,
        cancelId: 1,
        message: ko
          ? `${label} 결과를 원래 폴더에 적용할까요?`
          : `Apply ${label}'s result to the original folder?`,
        detail: `${target}\n\n${p.stat}`.slice(0, 4000),
      });
      if (response !== 0) return { error: "cancelled" };
      return applyRacePatch(target, p.patch);
    }
  );
}
