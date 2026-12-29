import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseWorkbook, SHEET_MAX_ROWS } from "../src/renderer/sheet-model";

const bytes = (wb: XLSX.WorkBook, bookType: XLSX.BookType = "xlsx"): Uint8Array =>
  new Uint8Array(XLSX.write(wb, { type: "array", bookType }) as ArrayBuffer);

function book(sheets: Record<string, XLSX.WorkSheet>): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  for (const [name, ws] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, ws, name);
  return wb;
}

const texts = (data: Uint8Array, path: string, sheet?: string): string[][] => {
  const wb = parseWorkbook(data, path);
  return wb.sheet(sheet ?? wb.sheetNames[0]!).rows.map((r) => r.cells.map((c) => c.text));
};

describe("parseWorkbook", () => {
  for (const type of ["xlsx", "biff8"] as const) {
    it(`reads Korean sheet names and text (${type})`, () => {
      const data = bytes(book({ 매출: XLSX.utils.aoa_to_sheet([["품목", "수량"], ["사과", 3]]) }), type);
      const wb = parseWorkbook(data, type === "xlsx" ? "a.xlsx" : "a.xls");
      expect(wb.sheetNames).toEqual(["매출"]);
      const sheet = wb.sheet("매출");
      expect(sheet.cols.map((c) => c.label)).toEqual(["A", "B"]);
      expect(sheet.rows[1]!.cells).toEqual([{ text: "사과" }, { text: "3", num: true }]);
    });
  }

  it("shows number formats and formulas saved without a value", () => {
    const ws = XLSX.utils.aoa_to_sheet([[0.25, 0]]);
    ws["A1"]!.z = "0%";
    ws["B1"] = { t: "n", f: "A1*2" };
    expect(texts(bytes(book({ s: ws })), "a.xlsx")).toEqual([["25%", "=A1*2"]]);
  });

  it("merges cells and skips the covered ones", () => {
    const ws = XLSX.utils.aoa_to_sheet([["제목", null, "x"], ["a", "b", "c"]]);
    ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
    const sheet = parseWorkbook(bytes(book({ s: ws })), "a.xlsx").sheet("s");
    expect(sheet.rows[0]!.cells).toEqual([{ text: "제목", colSpan: 2 }, { text: "x" }]);
    expect(sheet.rows[1]!.cells).toHaveLength(3);
  });

  it("leaves out hidden sheets", () => {
    const wb = book({ 보임: XLSX.utils.aoa_to_sheet([[1]]), 숨김: XLSX.utils.aoa_to_sheet([[2]]) });
    wb.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 1 }] };
    expect(parseWorkbook(bytes(wb), "a.xlsx").sheetNames).toEqual(["보임"]);
  });

  it("cuts long sheets and reports the real size", () => {
    const rows = Array.from({ length: SHEET_MAX_ROWS + 50 }, (_, i) => [i]);
    const sheet = parseWorkbook(bytes(book({ s: XLSX.utils.aoa_to_sheet(rows) })), "a.xlsx").sheet("s");
    expect(sheet.rows).toHaveLength(SHEET_MAX_ROWS);
    expect(sheet.truncated).toEqual({ rows: SHEET_MAX_ROWS + 50, cols: 1 });
  });

  it("keeps CSV values as written", () => {
    const data = new TextEncoder().encode("코드,날짜\n001,2026-01-02\n");
    expect(texts(data, "a.csv")).toEqual([["코드", "날짜"], ["001", "2026-01-02"]]);
  });

  it("reads CP949 CSV", () => {
    // "한글,1" in CP949
    const data = new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb, 0x2c, 0x31, 0x0a]);
    expect(texts(data, "a.csv")).toEqual([["한글", "1"]]);
  });

  it("splits TSV on tabs only", () => {
    expect(texts(new TextEncoder().encode("a,b\tc\n"), "a.tsv")).toEqual([["a,b", "c"]]);
  });

  it("rejects a broken workbook", () => {
    expect(() => parseWorkbook(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]), "a.xlsx")).toThrow();
  });
});
