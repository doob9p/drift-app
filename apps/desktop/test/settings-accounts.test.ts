import { describe, expect, it } from "vitest";
import { usageTone } from "../src/renderer/settings-accounts";

describe("usageTone", () => {
  it("warns at 30% left and turns critical at 10%", () => {
    expect(usageTone(31)).toBe("");
    expect(usageTone(30)).toBe("is-low");
    expect(usageTone(11)).toBe("is-low");
    expect(usageTone(10)).toBe("is-critical");
    expect(usageTone(0)).toBe("is-critical");
  });
});
