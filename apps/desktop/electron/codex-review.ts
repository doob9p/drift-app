/**
 * Codex review gate: when a card's turn changed code (or on request), Codex
 * reviews the repo's uncommitted changes with `codex exec review` in its
 * default read-only sandbox, and the card shows the findings as a badge.
 *
 * Two steps so the renderer only shows a spinner for a review that runs:
 * `review:prepare` decides (config, changed files, Codex installed) and
 * `review:run` runs it. One review per card at a time; a new run for the same
 * card stops the old one.
 */
import type { IpcMain } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { localShellEnv } from "@drift/host-local";
import { detectAgentCli } from "./agent-cli";
import { killTree } from "./verify-runner";
import {
  parseCodexReview,
  reviewStatusOf,
  type ReviewResult,
  type ReviewSkipReason,
  type ReviewTrigger,
} from "../src/shared/codex-review-core";

const REVIEW_TIMEOUT_MS = 10 * 60_000;
const MAX_STDERR_CHARS = 4_000;

type ReviewTarget =
  | { root: string; changedFiles: string[] }
  | { skip: "auto_off" | "not_repo" | "no_code_changes" };

export type CodexReviewDeps = {
  reviewTarget: (cardId: string, cwd: string, trigger: ReviewTrigger) => Promise<ReviewTarget>;
};

/** Drift's own variables must not reach the reviewer (no board access). */
const STRIP_ENV = ["DRIFT_HOOK_PORT", "DRIFT_CARD_ID"];

export function codexReviewArgs(outFile: string): string[] {
  return ["exec", "review", "--uncommitted", "--ephemeral", "-o", outFile];
}

export function registerCodexReviewIpc(ipc: IpcMain, deps: CodexReviewDeps): void {
  const running = new Map<string, ChildProcess>();
  /** cardId → root a prepared review will run in. */
  const prepared = new Map<string, { root: string; trigger: ReviewTrigger }>();

  ipc.handle(
    "review:prepare",
    async (
      _e,
      payload: { cardId?: string; cwd?: string; trigger?: ReviewTrigger }
    ): Promise<{ ok: true; changedFiles: string[] } | { skip: ReviewSkipReason; message?: string }> => {
      const cardId = typeof payload?.cardId === "string" ? payload.cardId : "";
      const cwd = typeof payload?.cwd === "string" ? payload.cwd.trim() : "";
      const trigger: ReviewTrigger = payload?.trigger === "manual" ? "manual" : "auto";
      if (!cardId) return { skip: "not_repo" };
      if (running.has(cardId) && trigger === "auto") return { skip: "busy" };
      const target = await deps.reviewTarget(cardId, cwd, trigger);
      if ("skip" in target) return { skip: target.skip };
      const cli = detectAgentCli("codex", localShellEnv());
      if (!cli.ok) return { skip: "codex_missing", message: cli.error };
      prepared.set(cardId, { root: target.root, trigger });
      return { ok: true, changedFiles: target.changedFiles };
    }
  );

  ipc.handle("review:run", async (_e, payload: { cardId?: string }): Promise<ReviewResult> => {
    const cardId = typeof payload?.cardId === "string" ? payload.cardId : "";
    const job = prepared.get(cardId);
    prepared.delete(cardId);
    const at = Date.now();
    if (!job) {
      return { status: "error", at, trigger: "manual", summary: "", findings: [], message: "Review was not prepared" };
    }
    const old = running.get(cardId);
    if (old) killTree(old);
    const base = { at, trigger: job.trigger, root: job.root };
    const cli = detectAgentCli("codex", localShellEnv());
    if (!cli.ok) return { ...base, status: "error", summary: "", findings: [], message: cli.error };
    // Codex opens -o without following symlinks: use the real path (macOS
    // tmpdir lives under the /var → /private/var link).
    const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "drift-review-")));
    const outFile = path.join(dir, "review.md");
    try {
      const r = await runCodex(cli.path, job.root, outFile, (child) => running.set(cardId, child));
      if (running.get(cardId) === r.child) running.delete(cardId);
      let text = "";
      try {
        text = await readFile(outFile, "utf8");
      } catch {
        /* no final message */
      }
      if (r.killed) {
        return { ...base, status: "error", summary: "", findings: [], message: r.timedOut ? "Codex review timed out" : "Review stopped" };
      }
      if (r.code !== 0 || !text.trim()) {
        const tail = r.stderr.trim().split("\n").slice(-6).join("\n");
        return {
          ...base,
          status: "error",
          summary: "",
          findings: [],
          message: tail || `codex exited with ${r.code}`,
        };
      }
      const parsed = parseCodexReview(text, job.root);
      return { ...base, at: Date.now(), status: reviewStatusOf(parsed.findings), ...parsed };
    } catch (err) {
      return { ...base, status: "error", summary: "", findings: [], message: err instanceof Error ? err.message : String(err) };
    } finally {
      void rm(dir, { recursive: true, force: true });
    }
  });

  ipc.handle("review:cancel", (_e, payload: { cardId?: string }) => {
    const child = typeof payload?.cardId === "string" ? running.get(payload.cardId) : undefined;
    if (child) killTree(child);
    return { ok: true };
  });
}

function runCodex(
  cliPath: string,
  cwd: string,
  outFile: string,
  onSpawn: (child: ChildProcess) => void
): Promise<{ code: number | null; stderr: string; killed: boolean; timedOut: boolean; child: ChildProcess }> {
  return new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = { ...localShellEnv(), ...process.env, NO_COLOR: "1" };
    for (const k of STRIP_ENV) delete env[k];
    const child = spawn(cliPath, codexReviewArgs(outFile), {
      cwd,
      env,
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    onSpawn(child);
    let stderr = "";
    let timedOut = false;
    let settled = false;
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (d: string) => {
      stderr = (stderr + d).slice(-MAX_STDERR_CHARS);
    });
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, REVIEW_TIMEOUT_MS);
    const finish = (code: number | null, signal: NodeJS.Signals | null, msg?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        code,
        stderr: msg ? `${stderr}\n${msg}` : stderr,
        killed: timedOut || signal !== null,
        timedOut,
        child,
      });
    };
    child.on("error", (err) => finish(null, null, err.message));
    child.on("close", (code, signal) => finish(code, signal));
  });
}
