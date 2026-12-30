import { describe, expect, it } from "vitest";
import { terminalNotice } from "../src/renderer/claude-screen";

const quiet = { running: false, waiting: false, unreadable: false, stuck: false, answerable: false };

describe("terminalNotice", () => {
  it("shows while the terminal needs the user", () => {
    expect(terminalNotice({ ...quiet, waiting: true })).toBe(true);
    expect(terminalNotice({ ...quiet, unreadable: true })).toBe(true);
    expect(terminalNotice({ ...quiet, stuck: true })).toBe(true);
  });

  it("goes away once a turn runs again, even if the input box is not read", () => {
    expect(terminalNotice({ ...quiet, running: true })).toBe(false);
  });

  it("is left as it is while the input box is only just missing", () => {
    expect(terminalNotice(quiet)).toBeNull();
    expect(terminalNotice({ ...quiet, answerable: true })).toBe(false);
  });
});
