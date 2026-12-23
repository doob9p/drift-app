import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseCodexRateLimits, readCodexUsage } from "../electron/codex-usage";

// Shape as Codex writes it (token_count event in a session rollout).
const line = (used: number, weeklyUsed: number | null) =>
  JSON.stringify({
    timestamp: "2026-12-23T03:00:00Z",
    type: "event_msg",
    payload: {
      type: "token_count",
      info: null,
      rate_limits: {
        limit_id: null,
        primary: { used_percent: used, window_minutes: 300, resets_at: 1798000000 },
        secondary:
          weeklyUsed === null
            ? null
            : { used_percent: weeklyUsed, window_minutes: 10080, resets_at: 1798500000 },
        credits: { has_credits: false },
      },
    },
  });

describe("parseCodexRateLimits", () => {
  it("takes the last snapshot, shortest window first", () => {
    const text = [line(10, 3), '{"type":"other"}', line(42, 8), ""].join("\n");
    expect(parseCodexRateLimits(text)).toEqual([
      { usedPercent: 42, windowMinutes: 300, resetsAt: 1798000000 },
      { usedPercent: 8, windowMinutes: 10080, resetsAt: 1798500000 },
    ]);
  });
  it("accepts a single window and skips broken lines", () => {
    expect(parseCodexRateLimits([line(5, null), '{"rate_limits": oops'].join("\n"))).toEqual([
      { usedPercent: 5, windowMinutes: 300, resetsAt: 1798000000 },
    ]);
  });
  it("null when there is no snapshot (e.g. a session that failed to sign in)", () => {
    expect(parseCodexRateLimits('{"type":"session_meta"}\n')).toBeNull();
  });
});

describe("readCodexUsage", () => {
  it("reads the newest rollout that has a snapshot", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "drift-codex-usage-"));
    const day = path.join(home, ".codex", "sessions", "2026", "12", "23");
    mkdirSync(day, { recursive: true });
    const older = path.join(day, "rollout-a.jsonl");
    const newer = path.join(day, "rollout-b.jsonl");
    writeFileSync(older, line(70, 20) + "\n");
    writeFileSync(newer, line(12, 4) + "\n");
    utimesSync(older, new Date(1000), new Date(1000));
    const prev = process.env.CODEX_HOME;
    delete process.env.CODEX_HOME;
    try {
      const u = await readCodexUsage(home);
      expect(u?.windows[0]?.usedPercent).toBe(12);
      expect(u?.windows[1]?.windowMinutes).toBe(10080);
    } finally {
      if (prev !== undefined) process.env.CODEX_HOME = prev;
    }
  });
});
