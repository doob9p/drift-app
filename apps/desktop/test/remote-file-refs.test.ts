import { describe, expect, it } from "vitest";
import { findFileRefs } from "../src/remote/file-refs";

const found = (text: string, code = false) => findFileRefs(text, code).map((r) => [r.path, r.line]);

describe("findFileRefs", () => {
  it("finds paths and lines in a sentence", () => {
    expect(found("src/login/form.tsx:42를 고치고 form.tsx:7, docs/a.md도 봤어요.")).toEqual([
      ["src/login/form.tsx", 42],
      ["form.tsx", 7],
      ["docs/a.md", undefined],
    ]);
  });

  it("leaves product names and web addresses alone", () => {
    expect(found("Node.js와 https://example.com/a/b.html 그리고 end.")).toEqual([]);
  });

  it("takes a bare name written as code", () => {
    expect(found("package.json", true)).toEqual([["package.json", undefined]]);
  });
});
