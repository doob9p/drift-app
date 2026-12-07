/** Pure schedule math for the automation tab (local time). No Electron imports so it is unit-testable. */

export type AutomationSchedule = {
  /** 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** Local "HH:MM". */
  time: string;
};

/** A tick this close after the due time still counts as "on time". Older = missed. */
export const DUE_GRACE_MS = 3 * 60_000;

export function parseTime(time: string): { h: number; m: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return { h, m: min };
}

function occurrenceOn(base: Date, offsetDays: number, h: number, m: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays, h, m, 0, 0);
}

/** First scheduled time strictly after `from`, or null when the schedule never fires. */
export function nextDueAt(schedule: AutomationSchedule, from: Date): Date | null {
  const t = parseTime(schedule.time);
  if (!t || schedule.days.length === 0) return null;
  for (let i = 0; i <= 7; i++) {
    const d = occurrenceOn(from, i, t.h, t.m);
    if (d.getTime() > from.getTime() && schedule.days.includes(d.getDay())) return d;
  }
  return null;
}

/** Latest scheduled time at or before `at`, or null. */
export function prevDueAt(schedule: AutomationSchedule, at: Date): Date | null {
  const t = parseTime(schedule.time);
  if (!t || schedule.days.length === 0) return null;
  for (let i = 0; i >= -7; i--) {
    const d = occurrenceOn(at, i, t.h, t.m);
    if (d.getTime() <= at.getTime() && schedule.days.includes(d.getDay())) return d;
  }
  return null;
}

export type TickVerdict =
  | { kind: "none" }
  | { kind: "due"; dueAt: number }
  | { kind: "missed"; dueAt: number };

/**
 * Decide what a scheduler tick at `now` should do.
 * `handledDueAt` is the latest due time already acted on (ran or flagged missed);
 * anything not newer than it is ignored so a due time never fires twice.
 */
export function classifyTick(
  schedule: AutomationSchedule,
  handledDueAt: number,
  now: Date
): TickVerdict {
  const due = prevDueAt(schedule, now);
  if (!due) return { kind: "none" };
  const dueAt = due.getTime();
  if (dueAt <= handledDueAt) return { kind: "none" };
  if (now.getTime() - dueAt <= DUE_GRACE_MS) return { kind: "due", dueAt };
  return { kind: "missed", dueAt };
}

/** Normalizes a stored/edited schedule (sorted unique valid days, valid HH:MM). */
export function normalizeSchedule(raw: unknown): AutomationSchedule {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const days = Array.isArray(r.days)
    ? [...new Set(r.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort(
        (a, b) => a - b
      )
    : [];
  const p = (typeof r.time === "string" && parseTime(r.time)) || { h: 18, m: 0 };
  return { days, time: `${String(p.h).padStart(2, "0")}:${String(p.m).padStart(2, "0")}` };
}
