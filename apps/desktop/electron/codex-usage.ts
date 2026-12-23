/**
 * Codex plan usage for the top strip. Codex writes its rate-limit snapshot
 * (`rate_limits` in `token_count` events) into each session rollout under
 * ~/.codex/sessions/YYYY/MM/DD/*.jsonl after every turn. We read the newest
 * one; nothing is sent anywhere.
 */
import { open, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type CodexUsageWindow = {
  /** 0–100 used. */
  usedPercent: number;
  windowMinutes: number;
  /** Unix epoch seconds. */
  resetsAt?: number;
};

export type CodexUsage = {
  windows: CodexUsageWindow[];
  /** Epoch ms of the rollout write the snapshot came from. */
  updatedAt: number;
};

function parseWindow(raw: unknown): CodexUsageWindow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const used = Number(o.used_percent);
  const minutes = Number(o.window_minutes);
  if (!Number.isFinite(used) || !Number.isFinite(minutes) || minutes <= 0) return null;
  const resets = Number(o.resets_at);
  return {
    usedPercent: Math.max(0, Math.min(100, used)),
    windowMinutes: minutes,
    ...(Number.isFinite(resets) && resets > 0 ? { resetsAt: resets } : {}),
  };
}

/** The last rate-limit snapshot in a rollout's text (JSON lines), shortest window first. */
export function parseCodexRateLimits(text: string): CodexUsageWindow[] | null {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line || !line.includes('"rate_limits"')) continue;
    let obj: unknown;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const limits = findRateLimits(obj);
    if (!limits) continue;
    const windows = [parseWindow(limits.primary), parseWindow(limits.secondary)].filter(
      (w): w is CodexUsageWindow => w !== null
    );
    if (windows.length) return windows.sort((a, b) => a.windowMinutes - b.windowMinutes);
  }
  return null;
}

function findRateLimits(obj: unknown, depth = 0): Record<string, unknown> | null {
  if (!obj || typeof obj !== "object" || depth > 5) return null;
  const o = obj as Record<string, unknown>;
  if (o.rate_limits && typeof o.rate_limits === "object") return o.rate_limits as Record<string, unknown>;
  for (const v of Object.values(o)) {
    const hit = findRateLimits(v, depth + 1);
    if (hit) return hit;
  }
  return null;
}

/** Newest few rollout files by mtime (walks only the latest day folders). */
async function newestRollouts(root: string, max = 4): Promise<Array<{ file: string; mtime: number }>> {
  const out: Array<{ file: string; mtime: number }> = [];
  const desc = async (dir: string) =>
    (await readdir(dir).catch(() => [] as string[])).sort().reverse();
  for (const y of (await desc(root)).slice(0, 2)) {
    for (const m of (await desc(path.join(root, y))).slice(0, 2)) {
      for (const d of (await desc(path.join(root, y, m))).slice(0, 3)) {
        const dir = path.join(root, y, m, d);
        for (const f of await desc(dir)) {
          if (!f.endsWith(".jsonl")) continue;
          const file = path.join(dir, f);
          const st = await stat(file).catch(() => null);
          if (st) out.push({ file, mtime: st.mtimeMs });
        }
      }
      if (out.length >= max * 3) break;
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, max);
}

/** Read up to the last `bytes` of a file (snapshots are near the end). */
async function tail(file: string, bytes = 512 * 1024): Promise<string> {
  const fh = await open(file, "r");
  try {
    const { size } = await fh.stat();
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    await fh.read(buf, 0, buf.length, start);
    const text = buf.toString("utf8");
    // Drop a partial first line when we started mid-file.
    return start > 0 ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    await fh.close();
  }
}

export async function readCodexUsage(home = os.homedir()): Promise<CodexUsage | null> {
  const root = path.join(process.env.CODEX_HOME || path.join(home, ".codex"), "sessions");
  for (const { file, mtime } of await newestRollouts(root)) {
    try {
      const windows = parseCodexRateLimits(await tail(file));
      if (windows) return { windows, updatedAt: mtime };
    } catch {
      /* unreadable: try the next one */
    }
  }
  return null;
}
