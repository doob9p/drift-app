/**
 * Local verify gate runner: runs configured (or package.json-auto-detected)
 * checks in the card's project with zero LLM tokens and returns a compact
 * result the renderer shows as a header badge / log modal.
 *
 * Config lives in userData/verify-config.json keyed by git root:
 *   { version: 1, projects: { [root]: { commands?: string[], autoRetry?: boolean } } }
 * `commands` omitted/null = auto-detect. `autoRetry` is OFF by default and the
 * runner never loops: it only reports the result; the renderer caps any
 * manual/auto send-back at 1.
 */
import type { IpcMain } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  buildVerifySummary,
  detectVerifyCommands,
  extractErrorSummary,
  filterCodeFiles,
  normalizeVerifyCommands,
  type VerifyCommandResult,
  type VerifyConfigView,
  type VerifyRunResult,
  type VerifyTrigger,
} from "../src/shared/verify-core";
import { resolveGitRoot } from "./claude-projects";
import { readChanges } from "./git-changes";

type VerifyRunnerDeps = { dataDir: () => string };

type StoredProjectConfig = { commands?: string[] | null; autoRetry?: boolean };
type StoredFile = { version: 1; projects: Record<string, StoredProjectConfig> };

const MAX_OUTPUT_CHARS = 160_000;
const MAX_LOG_TAIL_CHARS = 60_000;
const VERIFY_TIMEOUT_MS = 240_000;

function capText(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = 4_000;
  const tail = Math.max(0, max - head - 40);
  return `${text.slice(0, head)}\n… (중간 생략: 전체 ${text.length.toLocaleString()}자) …\n${text.slice(-tail)}`;
}

function keyFor(dir: string): string {
  const resolved = path.resolve(dir);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

async function readPackageJson(dir: string): Promise<{ pkg: unknown; exists: boolean }> {
  const file = path.join(dir, "package.json");
  if (!existsSync(file)) return { pkg: null, exists: false };
  try {
    return { pkg: JSON.parse(await readFile(file, "utf8")), exists: true };
  } catch {
    return { pkg: null, exists: false };
  }
}

/** Package.json commands for a card's cwd (falls back to the repo root). */
async function detectedCommandsFor(
  cwd: string,
  root: string | null
): Promise<string[]> {
  const local = await readPackageJson(cwd);
  const localCmds = local.exists ? detectVerifyCommands(local.pkg) : [];
  if (localCmds.length) return localCmds;
  if (root && keyFor(root) !== keyFor(cwd)) {
    const atRoot = await readPackageJson(root);
    if (atRoot.exists) return detectVerifyCommands(atRoot.pkg);
  }
  return localCmds;
}

function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    try {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } catch {
      /* ignore */
    }
    return;
  }
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      /* ignore */
    }
  }
}

function runShellCommand(
  command: string,
  cwd: string,
  timeoutMs: number
): Promise<VerifyCommandResult> {
  return new Promise((resolve) => {
    const started = Date.now();
    let buf = "";
    let timedOut = false;
    let settled = false;
    const env = {
      ...process.env,
      CI: "1",
      FORCE_COLOR: "0",
      NO_COLOR: "1",
    };
    let child: ChildProcess;
    try {
      child = spawn(command, {
        cwd,
        shell: true,
        windowsHide: true,
        detached: process.platform !== "win32",
        env,
      });
    } catch (err) {
      resolve({
        command,
        exitCode: null,
        durationMs: 0,
        output: err instanceof Error ? err.message : String(err),
      });
      return;
    }
    const append = (chunk: Buffer | string) => {
      buf += String(chunk);
      // Keep memory bounded while the command runs; keep the tail (errors at the end).
      if (buf.length > MAX_OUTPUT_CHARS * 2) buf = buf.slice(-MAX_OUTPUT_CHARS);
    };
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      // Give the shell a moment, then make sure it is gone.
      setTimeout(() => {
        if (!settled) killTree(child);
      }, 2000).unref?.();
    }, timeoutMs);
    const finish = (code: number | null, errMsg?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let output = buf;
      if (timedOut) {
        output += `\n[verify] timed out after ${Math.round(timeoutMs / 1000)}s`;
      }
      if (errMsg) output += `\n[verify] ${errMsg}`;
      resolve({
        command,
        exitCode: timedOut ? null : code,
        durationMs: Date.now() - started,
        output: capText(output, MAX_OUTPUT_CHARS),
        ...(timedOut ? { timedOut: true } : {}),
      });
    };
    child.on("error", (err) => finish(null, err.message));
    child.on("close", (code) => finish(code));
  });
}

export function registerVerifyIpc(ipc: IpcMain, deps: VerifyRunnerDeps): void {
  const configFile = () => path.join(deps.dataDir(), "verify-config.json");
  const queues = new Map<string, Promise<unknown>>();

  async function loadConfig(): Promise<StoredFile> {
    try {
      const raw = JSON.parse(await readFile(configFile(), "utf8")) as unknown;
      if (raw && typeof raw === "object") {
        const projects = (raw as { projects?: unknown }).projects;
        if (projects && typeof projects === "object") {
          return { version: 1, projects: projects as Record<string, StoredProjectConfig> };
        }
      }
    } catch {
      /* first run */
    }
    return { version: 1, projects: {} };
  }

  async function saveConfig(file: StoredFile): Promise<void> {
    const target = configFile();
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  }

  async function configView(cwd: string): Promise<VerifyConfigView> {
    const root = (await resolveGitRoot(cwd)) || null;
    const key = keyFor(root || cwd);
    const stored = (await loadConfig()).projects[key] ?? {};
    const detected = await detectedCommandsFor(cwd, root);
    const configured = Array.isArray(stored.commands)
      ? normalizeVerifyCommands(stored.commands)
      : null;
    const effective = configured !== null ? configured : detected;
    const source = configured !== null ? (configured.length ? "config" : "none") : detected.length ? "auto" : "none";
    return {
      cwd,
      root,
      detected,
      configured,
      effective,
      source,
      autoRetry: stored.autoRetry === true,
    };
  }

  ipc.handle(
    "verify:get-config",
    async (_e, payload: { cwd?: string }): Promise<VerifyConfigView | { error: string }> => {
      const cwd = typeof payload?.cwd === "string" ? payload.cwd.trim() : "";
      if (!cwd || !existsSync(cwd)) return { error: "not_found" };
      return configView(cwd);
    }
  );

  ipc.handle(
    "verify:set-config",
    async (
      _e,
      payload: { cwd?: string; commands?: string[] | null; autoRetry?: boolean }
    ): Promise<VerifyConfigView | { error: string }> => {
      const cwd = typeof payload?.cwd === "string" ? payload.cwd.trim() : "";
      if (!cwd || !existsSync(cwd)) return { error: "not_found" };
      const root = (await resolveGitRoot(cwd)) || null;
      const key = keyFor(root || cwd);
      const file = await loadConfig();
      const next: StoredProjectConfig = { ...(file.projects[key] ?? {}) };
      if (payload && "commands" in payload) {
        const normalized = normalizeVerifyCommands(payload.commands);
        if (normalized === null) delete next.commands;
        else next.commands = normalized;
      }
      if (payload && typeof payload.autoRetry === "boolean") {
        next.autoRetry = payload.autoRetry;
      }
      file.projects[key] = next;
      await saveConfig(file);
      return configView(cwd);
    }
  );

  const enqueue = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = queues.get(key) ?? Promise.resolve();
    const run = prev.then(() => fn());
    const tail = run.then(
      () => undefined,
      () => undefined
    );
    queues.set(key, tail);
    void tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key);
    });
    return run;
  };

  ipc.handle(
    "verify:run",
    async (
      _e,
      payload: { cardId?: string; cwd?: string; trigger?: VerifyTrigger }
    ): Promise<VerifyRunResult> => {
      const cwd = typeof payload?.cwd === "string" ? payload.cwd.trim() : "";
      const trigger: VerifyTrigger = payload?.trigger === "manual" ? "manual" : "auto";
      const at0 = Date.now();
      const base = { at: at0, trigger, cwd, commands: [] as VerifyCommandResult[], changedFiles: [] as string[], summary: "", logTail: "" };
      if (!cwd || !existsSync(cwd)) {
        return { ...base, status: "error", message: "Folder not found" };
      }
      const root = (await resolveGitRoot(cwd)) || null;
      if (!root) {
        return { ...base, status: "skipped", reason: "not_repo" };
      }
      return enqueue(keyFor(root), async (): Promise<VerifyRunResult> => {
        const at = Date.now();
        try {
          const changes = await readChanges(root);
          const allChanged = changes.repo ? changes.files.map((f) => f.path) : [];
          const codeChanged = filterCodeFiles(allChanged);
          // Auto runs only when code files changed (skip pure Q&A / docs-only turns).
          if (trigger === "auto" && codeChanged.length === 0) {
            return { ...base, at, status: "skipped", reason: "no_code_changes", root, changedFiles: allChanged };
          }
          const stored =
            (await loadConfig()).projects[keyFor(root)] ?? {};
          const detected = await detectedCommandsFor(cwd, root);
          const configured = Array.isArray(stored.commands)
            ? normalizeVerifyCommands(stored.commands)
            : null;
          const commands = configured !== null ? configured : detected;
          if (!commands.length) {
            return {
              ...base,
              at,
              status: "skipped",
              reason: "no_commands",
              root,
              changedFiles: codeChanged.length ? codeChanged : allChanged,
            };
          }
          const results: VerifyCommandResult[] = [];
          let failed: VerifyCommandResult | undefined;
          for (const command of commands) {
            const r = await runShellCommand(command, cwd, VERIFY_TIMEOUT_MS);
            results.push(r);
            if (r.exitCode !== 0 || r.timedOut) {
              failed = r;
              break;
            }
          }
          const log = results
            .map((r) => `$ ${r.command}\n${r.output}`)
            .join("\n\n");
          const logTail = capText(log, MAX_LOG_TAIL_CHARS);
          const errorSummary = failed ? extractErrorSummary(failed.output) : "";
          return {
            status: failed ? "failed" : "passed",
            at: Date.now(),
            trigger,
            cwd,
            root,
            commands: results,
            changedFiles: codeChanged.length ? codeChanged : allChanged,
            summary: buildVerifySummary(results),
            ...(errorSummary ? { errorSummary } : {}),
            logTail,
          };
        } catch (err) {
          return {
            ...base,
            at: Date.now(),
            status: "error",
            root,
            message: err instanceof Error ? err.message : String(err),
          };
        }
      });
    }
  );
}
