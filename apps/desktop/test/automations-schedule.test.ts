import { describe, expect, it } from "vitest";
import {
  DUE_GRACE_MS,
  classifyTick,
  nextDueAt,
  normalizeSchedule,
  parseTime,
  prevDueAt,
} from "../electron/automations-schedule";

const WEEKDAYS = { days: [1, 2, 3, 4, 5], time: "18:00" };
// 2026-12-07 is a Monday.
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m, 0, 0);

describe("parseTime", () => {
  it("accepts HH:MM and rejects bad values", () => {
    expect(parseTime("18:00")).toEqual({ h: 18, m: 0 });
    expect(parseTime("9:05")).toEqual({ h: 9, m: 5 });
    expect(parseTime("24:00")).toBeNull();
    expect(parseTime("18:60")).toBeNull();
    expect(parseTime("abc")).toBeNull();
  });
});

describe("nextDueAt", () => {
  it("returns later today when the time has not passed", () => {
    expect(nextDueAt(WEEKDAYS, at(7, 9))).toEqual(at(7, 18));
  });
  it("rolls to the next day once the time has passed", () => {
    expect(nextDueAt(WEEKDAYS, at(7, 18, 1))).toEqual(at(8, 18));
  });
  it("is strictly after `from` when exactly on the due time", () => {
    expect(nextDueAt(WEEKDAYS, at(7, 18))).toEqual(at(8, 18));
  });
  it("skips the weekend", () => {
    expect(nextDueAt(WEEKDAYS, at(11, 19))).toEqual(at(14, 18));
  });
  it("handles a single weekday schedule (Friday 17:30)", () => {
    expect(nextDueAt({ days: [5], time: "17:30" }, at(7, 9))).toEqual(at(11, 17, 30));
    expect(nextDueAt({ days: [5], time: "17:30" }, at(11, 17, 31))).toEqual(at(18, 17, 30));
  });
  it("is null with no days or a bad time", () => {
    expect(nextDueAt({ days: [], time: "18:00" }, at(7, 9))).toBeNull();
    expect(nextDueAt({ days: [1], time: "x" }, at(7, 9))).toBeNull();
  });
  it("crosses a month boundary", () => {
    // Thu 2026-12-31 19:00 → Fri 2027-01-01 18:00
    expect(nextDueAt(WEEKDAYS, new Date(2026, 11, 31, 19, 0))).toEqual(new Date(2027, 0, 1, 18, 0));
  });
});

describe("prevDueAt", () => {
  it("returns today's time once it has passed", () => {
    expect(prevDueAt(WEEKDAYS, at(7, 18, 30))).toEqual(at(7, 18));
  });
  it("includes exactly the due time", () => {
    expect(prevDueAt(WEEKDAYS, at(7, 18))).toEqual(at(7, 18));
  });
  it("falls back to the last scheduled day", () => {
    expect(prevDueAt(WEEKDAYS, at(7, 9))).toEqual(at(4, 18)); // Monday morning → Friday
  });
});

describe("classifyTick", () => {
  const FRI = { days: [5], time: "17:30" };
  it("is due right at the time", () => {
    expect(classifyTick(FRI, 0, at(11, 17, 30))).toEqual({ kind: "due", dueAt: at(11, 17, 30).getTime() });
  });
  it("is still due within the grace window", () => {
    const now = new Date(at(11, 17, 30).getTime() + DUE_GRACE_MS);
    expect(classifyTick(FRI, 0, now).kind).toBe("due");
  });
  it("is missed past the grace window", () => {
    const now = new Date(at(11, 17, 30).getTime() + DUE_GRACE_MS + 1);
    expect(classifyTick(FRI, 0, now)).toEqual({ kind: "missed", dueAt: at(11, 17, 30).getTime() });
  });
  it("does nothing once that due time was handled", () => {
    expect(classifyTick(FRI, at(11, 17, 30).getTime(), at(11, 17, 31)).kind).toBe("none");
  });
  it("flags only the latest due time after a long sleep", () => {
    // Asleep over Mon–Wed weekday runs; waking Thu 9:00 reports Wed 18:00 once.
    const v = classifyTick(WEEKDAYS, at(7, 18).getTime(), at(10, 9));
    expect(v).toEqual({ kind: "missed", dueAt: at(9, 18).getTime() });
  });
  it("ignores due times before the automation was created", () => {
    expect(classifyTick(WEEKDAYS, at(7, 20).getTime(), at(8, 9)).kind).toBe("none");
  });
  it("does nothing for an empty schedule", () => {
    expect(classifyTick({ days: [], time: "18:00" }, 0, at(7, 18)).kind).toBe("none");
  });
});

describe("normalizeSchedule", () => {
  it("sorts, dedupes and drops invalid days", () => {
    expect(normalizeSchedule({ days: [5, 1, 1, 9, -1, 2.5, "3"], time: "7:05" })).toEqual({
      days: [1, 5],
      time: "07:05",
    });
  });
  it("sorts numerically (not lexically)", () => {
    expect(normalizeSchedule({ days: [6, 10 > 9 ? 2 : 0], time: "18:00" }).days).toEqual([2, 6]);
  });
  it("defaults bad input", () => {
    expect(normalizeSchedule(null)).toEqual({ days: [], time: "18:00" });
    expect(normalizeSchedule({ days: [1], time: "99:99" })).toEqual({ days: [1], time: "18:00" });
  });
});
