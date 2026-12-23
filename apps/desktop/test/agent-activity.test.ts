import { describe, expect, it } from "vitest";
import { createActivityTracker } from "../src/renderer/agent-activity";

function setup() {
  const events: string[] = [];
  let clock = 0;
  let pending: { fn: () => void; ms: number } | null = null;
  const tracker = createActivityTracker({
    quietMs: 4000,
    minRunMs: 1500,
    now: () => clock,
    onStatus: (id, s) => events.push(`${id}:${s}`),
    setTimer: (fn, ms) => {
      pending = { fn, ms };
      return 1 as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: () => {
      pending = null;
    },
  });
  const fire = () => {
    const p = pending;
    pending = null;
    p?.fn();
  };
  const at = (ms: number) => {
    clock = ms;
  };
  return { tracker, events, fire, at };
}

describe("agent activity fallback", () => {
  it("ignores output until the user submits a line", () => {
    const { tracker, events, at } = setup();
    tracker.watch("c");
    tracker.noteOutput("c"); // startup screen, login prompt, …
    tracker.noteInput("c", "hel");
    at(5000);
    tracker.noteOutput("c"); // echo of typing
    expect(events).toEqual([]);
  });

  it("a brief redraw after Enter (menu pick, login screen) is not a turn", () => {
    const { tracker, events, fire, at } = setup();
    tracker.watch("c");
    tracker.noteInput("c", "\r");
    at(0);
    tracker.noteOutput("c");
    at(400);
    tracker.noteOutput("c");
    fire(); // quiet
    expect(events).toEqual([]);
  });

  it("sustained output → running; quiet → waiting (never claims done)", () => {
    const { tracker, events, fire, at } = setup();
    tracker.watch("c");
    tracker.noteInput("c", "\r");
    at(0);
    tracker.noteOutput("c");
    at(1600);
    tracker.noteOutput("c");
    expect(events).toEqual(["c:running"]);
    fire();
    expect(events).toEqual(["c:running", "c:waiting"]);
    at(9000);
    tracker.noteOutput("c"); // idle redraw, not armed
    expect(events).toEqual(["c:running", "c:waiting"]);
  });

  it("a real hook turns the fallback off for that card", () => {
    const { tracker, events, at } = setup();
    tracker.watch("c");
    tracker.noteHook("c");
    tracker.noteInput("c", "\r");
    at(0);
    tracker.noteOutput("c");
    at(3000);
    tracker.noteOutput("c");
    expect(events).toEqual([]);
    expect(tracker.isHooked("c")).toBe(true);
  });

  it("does nothing for cards it doesn't watch (Claude)", () => {
    const { tracker, events, at } = setup();
    tracker.noteInput("claude", "\r");
    at(0);
    tracker.noteOutput("claude");
    at(3000);
    tracker.noteOutput("claude");
    expect(events).toEqual([]);
  });
});
