import { describe, expect, it } from "vitest";
import { DEFAULT_LAYOUT, moveTab, normalizeLayout } from "../src/renderer/rail-layout";

describe("normalizeLayout", () => {
  it("defaults to folder, AI, then SSH on the rail, with the team inbox under …", () => {
    expect(DEFAULT_LAYOUT.rail).toEqual(["files", "projects", "sessions"]);
    expect(DEFAULT_LAYOUT.more[0]).toBe("inbox");
  });
  it("falls back to the default for bad input", () => {
    expect(normalizeLayout(null)).toEqual(DEFAULT_LAYOUT);
    expect(normalizeLayout("x")).toEqual(DEFAULT_LAYOUT);
  });
  it("keeps a saved order", () => {
    const l = normalizeLayout({
      rail: ["files", "sessions"],
      more: ["inbox", "projects", "flows", "automations", "journal", "meetings"],
    });
    expect(l.rail).toEqual(["files", "sessions"]);
    expect(l.more[0]).toBe("inbox");
  });
  it("drops unknown and duplicate ids", () => {
    const l = normalizeLayout({ rail: ["files", "files", "nope", 3], more: ["files", "flows"] });
    expect(l.rail.filter((x) => x === "files")).toHaveLength(1);
    expect(l.more).not.toContain("files");
    expect([...l.rail, ...l.more]).not.toContain("nope");
  });
  it("puts tabs missing from an older save back where they default to", () => {
    const l = normalizeLayout({ rail: ["sessions"], more: ["journal"] });
    expect(l.rail).toEqual(["sessions", "files", "projects"]);
    expect(l.more).toEqual(["journal", "inbox", "flows", "automations", "meetings"]);
    expect(new Set([...l.rail, ...l.more]).size).toBe(8);
  });
});

describe("moveTab", () => {
  it("reorders within the rail", () => {
    const l = moveTab(DEFAULT_LAYOUT, "sessions", "rail", 0);
    expect(l.rail).toEqual(["sessions", "files", "projects"]);
  });
  it("moves from the rail into the popover at a position", () => {
    const l = moveTab(DEFAULT_LAYOUT, "files", "more", 1);
    expect(l.rail).not.toContain("files");
    expect(l.more).toEqual(["inbox", "files", "flows", "automations", "journal", "meetings"]);
  });
  it("moves from the popover onto the rail", () => {
    const l = moveTab(DEFAULT_LAYOUT, "inbox", "rail", 0);
    expect(l.rail).toEqual(["inbox", "files", "projects", "sessions"]);
    expect(l.more).not.toContain("inbox");
  });
  it("clamps an out-of-range index and never duplicates a tab", () => {
    const l = moveTab(DEFAULT_LAYOUT, "flows", "more", 99);
    expect(l.more.at(-1)).toBe("flows");
    expect([...l.rail, ...l.more]).toHaveLength(8);
  });
});
