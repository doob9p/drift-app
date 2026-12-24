import { describe, expect, it } from "vitest";
import {
  buildReviewFixPrompt,
  parseCodexReview,
  reviewStatusOf,
} from "../src/shared/codex-review-core";

// Real output of `codex exec review --uncommitted` (codex-cli 0.180).
const SAMPLE = `The division guard uses assignment rather than comparison and never triggers, while the new \`last()\` function indexes one position beyond the array.

Full review comments:

- [P1] Compare the divisor instead of assigning to it — /repo/src/m.ts:2-2
  When \`b\` is nonzero, \`b = 0\` assigns zero and evaluates falsy, so the guard is skipped.
  Use an equality comparison such as \`b === 0\`.

- [P2] Use the final valid array index — /repo/src/m.ts:6-6
  \`items.length\` is one past the final valid index.
`;

describe("parseCodexReview", () => {
  it("splits summary and findings, with paths relative to the repo", () => {
    const r = parseCodexReview(SAMPLE, "/repo");
    expect(r.summary).toMatch(/^The division guard/);
    expect(r.findings).toHaveLength(2);
    expect(r.findings[0]).toEqual({
      priority: 1,
      title: "Compare the divisor instead of assigning to it",
      location: "src/m.ts:2-2",
      body:
        "When `b` is nonzero, `b = 0` assigns zero and evaluates falsy, so the guard is skipped.\nUse an equality comparison such as `b === 0`.",
    });
    expect(r.findings[1]!.priority).toBe(2);
    expect(r.findings[1]!.location).toBe("src/m.ts:6-6");
    expect(reviewStatusOf(r.findings)).toBe("findings");
  });

  it("a clean review has a summary and no findings", () => {
    const r = parseCodexReview("I did not find any issues in the changes.\n");
    expect(r.findings).toEqual([]);
    expect(r.summary).toBe("I did not find any issues in the changes.");
    expect(reviewStatusOf(r.findings)).toBe("clean");
  });

  it("keeps a finding whose location is missing", () => {
    const r = parseCodexReview("x\n\n- [P0] Whole design is unsafe\n  because.");
    expect(r.findings[0]).toMatchObject({ priority: 0, title: "Whole design is unsafe", location: "" });
  });
});

describe("buildReviewFixPrompt", () => {
  it("lists every finding with its location and body", () => {
    const { findings } = parseCodexReview(SAMPLE, "/repo");
    const p = buildReviewFixPrompt({ findings });
    expect(p).toContain("- [P1] Compare the divisor instead of assigning to it (src/m.ts:2-2)");
    expect(p).toContain("  Use an equality comparison");
    expect(p).toContain("- [P2] Use the final valid array index (src/m.ts:6-6)");
  });
});
