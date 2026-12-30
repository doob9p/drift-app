import { describe, expect, it } from "vitest";
import { byteRange } from "../electron/media-protocol.js";

describe("byteRange", () => {
  it("answers whole, open-ended, closed and suffix ranges", () => {
    expect(byteRange(null, 100)).toEqual([0, 99]);
    expect(byteRange("bytes=10-", 100)).toEqual([10, 99]);
    expect(byteRange("bytes=10-500", 100)).toEqual([10, 99]);
    expect(byteRange("bytes=-20", 100)).toEqual([80, 99]);
  });

  it("refuses a range past the end", () => {
    expect(byteRange("bytes=100-", 100)).toBeNull();
  });
});
