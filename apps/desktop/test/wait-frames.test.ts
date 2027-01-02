import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { waitFrames } from "../src/renderer/wait-frames";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("waits for the frames asked for when the window is drawing", async () => {
  const frames: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => frames.push(cb));
  const done = vi.fn();
  void waitFrames(2).then(done);
  frames.shift()!();
  await Promise.resolve();
  expect(done).not.toHaveBeenCalled();
  frames.shift()!();
  await Promise.resolve();
  expect(done).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test("goes on without frames when the window is hidden", async () => {
  vi.stubGlobal("requestAnimationFrame", () => 0);
  const done = vi.fn();
  void waitFrames(3).then(done);
  await vi.advanceTimersByTimeAsync(1000);
  expect(done).toHaveBeenCalledOnce();
});
