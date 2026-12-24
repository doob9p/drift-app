import { describe, expect, it } from "vitest";
import { buildRacePrompt, raceBranch, raceId, raceLayout } from "../src/shared/race-core";

describe("race helpers", () => {
  it("makes a git-safe id and one branch per agent", () => {
    const id = raceId(new Date(2026, 11, 24, 9, 5, 30).getTime(), "Ab/1!2");
    expect(id).toBe("1224-090530-Ab12");
    expect(raceBranch(id, "codex")).toBe("drift/race/1224-090530-Ab12-codex");
  });

  it("keeps the kickoff prompt on one line and says to leave changes uncommitted", () => {
    const p = buildRacePrompt("  fix the\n\nlogin bug \n");
    expect(p).not.toMatch(/[\r\n]/);
    expect(p.startsWith("fix the login bug (")).toBe(true);
    expect(p).toContain("uncommitted");
  });

  it("lays cards out in a row under the source", () => {
    expect(raceLayout({ x: 100, y: 50, h: 600 }, 3, { w: 700, gap: 40 })).toEqual([
      { x: 100, y: 730 },
      { x: 840, y: 730 },
      { x: 1580, y: 730 },
    ]);
  });
});
