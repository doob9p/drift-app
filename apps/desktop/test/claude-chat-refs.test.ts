import { describe, expect, it } from "vitest";
import { splitRefs } from "../src/shared/claude-chat-refs-core";

describe("splitRefs", () => {
  it("takes a whole PDF and a web card out of the message", () => {
    const { text, refs } = splitRefs(
      '[pdf:c1 "설계서.pdf" "/a/설계서.pdf"] [web:w2 "Docs" https://example.com/x] 정리해 줘'
    );
    expect(text).toBe("정리해 줘");
    expect(refs.map((r) => [r.kind, r.label, r.cardId, r.page])).toEqual([
      ["pdf", "설계서.pdf", "c1", undefined],
      ["web", "Docs", "w2", undefined],
    ]);
  });

  it("shows no page for an older whole-file reference", () => {
    expect(splitRefs('[pdf "a" "/a.pdf" p.3]').refs[0]!.page).toBeUndefined();
  });

  it("keeps the page and words of a picked passage", () => {
    const { text, refs } = splitRefs('"핵심 문장" (설계서 (v2).pdf p.3) 이게 뭐야?');
    expect(text).toBe("이게 뭐야?");
    expect(refs[0]).toMatchObject({ label: "설계서 (v2).pdf", page: 3, quote: "핵심 문장" });
  });

  it("reads a picked area", () => {
    expect(splitRefs("[설계서 4페이지 선택 영역 — pdf_view로 확인]").refs[0]).toMatchObject({
      label: "설계서",
      page: 4,
    });
  });

  it("leaves ordinary text alone", () => {
    const plain = '  "따옴표" 와 [대괄호] 는 그대로  ';
    expect(splitRefs(plain)).toEqual({ text: plain, refs: [] });
  });
});
