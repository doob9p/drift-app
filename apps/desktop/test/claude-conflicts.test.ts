import { describe, expect, it } from "vitest";
import {
  createEditTracker,
  extractEditHunks,
  lineDiff,
} from "../src/renderer/claude-conflicts";

describe("extractEditHunks", () => {
  it("reads Edit, MultiEdit and Write inputs", () => {
    expect(
      extractEditHunks({ tool_name: "Edit", tool_input: { old_string: "a", new_string: "b" } })
    ).toEqual([{ old: "a", new: "b" }]);
    expect(
      extractEditHunks({
        tool_name: "MultiEdit",
        tool_input: { edits: [{ old_string: "1", new_string: "2" }, null] },
      })
    ).toEqual([{ old: "1", new: "2" }]);
    expect(extractEditHunks({ tool_name: "Write", tool_input: { content: "x" } })).toEqual([
      { old: "", new: "x", write: true },
    ]);
    expect(extractEditHunks({ tool_name: "Bash", tool_input: {} })).toEqual([]);
    expect(extractEditHunks(undefined)).toEqual([]);
  });
});

describe("lineDiff", () => {
  it("marks kept, removed and added lines", () => {
    expect(lineDiff("a\nb\nc", "a\nB\nc\nd")).toEqual([
      { op: " ", text: "a" },
      { op: "-", text: "b" },
      { op: "+", text: "B" },
      { op: " ", text: "c" },
      { op: "+", text: "d" },
    ]);
  });
  it("handles empty sides", () => {
    expect(lineDiff("", "x")).toEqual([{ op: "+", text: "x" }]);
    expect(lineDiff("x", "")).toEqual([{ op: "-", text: "x" }]);
  });
});

describe("createEditTracker", () => {
  it("reports other cards that edited the same file within the window", () => {
    const tr = createEditTracker(1000);
    expect(tr.record("A", "/r/x.ts", 0)).toEqual([]);
    expect(tr.record("B", "/r/x.ts", 500)).toEqual(["A"]);
    expect(tr.conflictsFor("A")).toEqual([{ file: "/r/x.ts", others: ["B"] }]);
  });

  it("ages out old edits", () => {
    const tr = createEditTracker(1000);
    tr.record("A", "/r/x.ts", 0);
    expect(tr.record("B", "/r/x.ts", 2000)).toEqual([]);
  });

  it("keeps per-card hunks, oldest card first", () => {
    const tr = createEditTracker(10_000);
    tr.record("A", "/r/x.ts", 0, [{ old: "1", new: "2" }]);
    tr.record("B", "/r/x.ts", 10, [{ old: "3", new: "4" }]);
    tr.record("A", "/r/x.ts", 20, [{ old: "5", new: "6" }]);
    const edits = tr.editsFor("/r/x.ts");
    expect(edits.map((e) => e.cardId)).toEqual(["B", "A"]);
    expect(edits.find((e) => e.cardId === "A")?.hunks).toHaveLength(2);
  });

  it("forget drops a card and its hunks", () => {
    const tr = createEditTracker(10_000);
    tr.record("A", "/r/x.ts", 0, [{ old: "1", new: "2" }]);
    tr.record("B", "/r/x.ts", 1);
    expect(tr.forget("A")).toEqual(["B"]);
    expect(tr.editsFor("/r/x.ts").map((e) => e.cardId)).toEqual(["B"]);
  });
});
