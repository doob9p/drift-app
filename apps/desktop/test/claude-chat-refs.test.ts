import { describe, expect, it } from "vitest";
import { splitRefs, wrapBrief } from "../src/shared/claude-chat-refs-core";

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

  it("takes a spreadsheet out, naming the picked tab", () => {
    const { text, refs } = splitRefs('[sheet:s1 "예산.xlsx" "/a/예산.xlsx" "3월"] [sheet "b.csv" "/b.csv"] 합계');
    expect(text).toBe("합계");
    expect(refs.map((r) => [r.kind, r.label, r.cardId])).toEqual([
      ["sheet", "예산.xlsx · 3월", "s1"],
      ["sheet", "b.csv", undefined],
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

  it("folds an inbox brief whole, with where it came from", () => {
    const body = '# 작업\n\n"핵심" (설계서.pdf p.3)';
    const { text, refs } = splitRefs(`${wrapBrief('결과 "코드"', "홍길동", "back, front", body)} 진행해`);
    expect(text).toBe("진행해");
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ kind: "brief", label: "결과  코드", from: "홍길동", channels: "back, front", body });
  });

  it("leaves ordinary text alone", () => {
    const plain = '  "따옴표" 와 [대괄호] 는 그대로  ';
    expect(splitRefs(plain)).toEqual({ text: plain, refs: [] });
  });
});
