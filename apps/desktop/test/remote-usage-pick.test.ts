import { describe, expect, it } from "vitest";
import { usageFor } from "../src/remote/usage-pick";
import type { RemoteUsageWindow } from "../src/shared/remote-core";

const windows: RemoteUsageWindow[] = [
  { agent: "claude", minutes: 10080, usedPercent: 58 },
  { agent: "claude", minutes: 300, usedPercent: 35 },
  { agent: "codex", minutes: 300, usedPercent: 72 },
];

describe("usage gauge of a chat", () => {
  it("takes the card's AI, shortest window first, and shows the fullest one", () => {
    const got = usageFor(windows, "claude");
    expect(got?.windows.map((w) => w.minutes)).toEqual([300, 10080]);
    expect(got?.peak).toBe(58);
  });

  it("is nothing for an AI with no usage data", () => {
    expect(usageFor(windows, "gemini")).toBeNull();
    expect(usageFor([], "codex")).toBeNull();
  });
});
