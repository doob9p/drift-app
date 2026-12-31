import { describe, expect, it } from "vitest";
import { riskyLabel } from "../electron/web-ai-risk";

const URL_A = "http://localhost:3000/admin/products";

describe("web AI risky click", () => {
  it("asks about delete and payment labels by default", () => {
    expect(riskyLabel(["취소", "삭제"], URL_A, undefined)).toBe("삭제");
    expect(riskyLabel(["Buy now"], URL_A, undefined)).toBe("Buy now");
    expect(riskyLabel(["저장"], URL_A, undefined)).toBeUndefined();
  });

  it("skips delete on the site where asking was turned off", () => {
    expect(riskyLabel(["삭제", "탈퇴", "Delete"], URL_A, "http://localhost:3000")).toBeUndefined();
  });

  it("still asks about payment and transfer there", () => {
    for (const label of ["결제하기", "송금", "Place order", "결제수단 삭제"]) {
      expect(riskyLabel([label], URL_A, "http://localhost:3000")).toBe(label);
    }
  });

  it("asks again on another site, port or an unreadable url", () => {
    for (const url of ["https://admin.example.com/", "http://localhost:4000/", "about:blank", ""]) {
      expect(riskyLabel(["삭제"], url, "http://localhost:3000")).toBe("삭제");
    }
    expect(riskyLabel(["삭제"], "about:blank", "null")).toBe("삭제");
  });
});
