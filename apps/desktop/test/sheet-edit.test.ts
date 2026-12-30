import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import iconv from "iconv-lite";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { patchDelimited, saveSheet, sheetMeta } from "../electron/sheet-file";
import { patchXlsx, wrappedCells } from "../electron/xlsx-patch";
import { crc32, openZip } from "../electron/zip-patch";
import { parseWorkbook } from "../src/renderer/sheet-model";
import { parseInput, shiftFormula } from "../src/shared/sheet-input";

/** A stored / deflated zip written by hand, so every part is known exactly. */
function zip(parts: Record<string, string | Buffer>): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(parts)) {
    const data = Buffer.from(content);
    const packed = deflateRawSync(data, { level: 1 });
    const n = Buffer.from(name);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc32(data), 14);
    h.writeUInt32LE(packed.length, 18);
    h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 6);
    h.copy(c, 10, 8, 30);
    c.writeUInt32LE(offset, 42);
    local.push(h, n, packed);
    central.push(c, n);
    offset += 30 + n.length + packed.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}

const rels = (list: Array<[string, string, string]>) =>
  `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`)
    .join("")}</Relationships>`;

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const SHEET1 =
  `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><dimension ref="A1:D5"/><cols><col min="1" max="3" width="12" customWidth="1" style="0"/></cols><sheetData>` +
  `<row r="1" spans="1:3" ht="30" customHeight="1"><c r="A1" s="1" t="s"><v>0</v></c><c r="C1" s="1"/></row>` +
  `<row r="2"><c r="A2" s="2"><v>45000</v></c><c r="B2" s="3"><v>0.5</v></c><c r="C2"><f t="shared" ref="C2:C4" si="0">B2*$B$2</f><v>0.25</v></c></row>` +
  `<row r="3"><c r="C3"><f t="shared" si="0"/><v>1</v></c></row>` +
  `<row r="4"><c r="C4"><f t="shared" si="0"/><v>2</v></c></row>` +
  `<row r="5"><c r="A5"><f t="array" ref="A5:B5">{1,2}</f><v>1</v></c><c r="B5"><v>2</v></c><c r="D5" t="s"><v>1</v></c></row>` +
  `</sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells><drawing r:id="rId1"/></worksheet>`;

const parts = {
  "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/calcChain.xml" ContentType="x"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
  "_rels/.rels": rels([["rId1", "officeDocument", "xl/workbook.xml"]]),
  "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets><sheet name="매출 &amp; 합계" sheetId="1" r:id="rId1"/><sheet name="기타" sheetId="2" r:id="rId2"/></sheets><calcPr calcId="1"/></workbook>`,
  "xl/_rels/workbook.xml.rels": rels([
    ["rId1", "worksheet", "worksheets/sheet1.xml"],
    ["rId2", "worksheet", "worksheets/sheet2.xml"],
    ["rId3", "styles", "styles.xml"],
    ["rId4", "sharedStrings", "sharedStrings.xml"],
    ["rId5", "calcChain", "calcChain.xml"],
  ]),
  "xl/styles.xml": `<?xml version="1.0"?><styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="0" fontId="1"><alignment horizontal="center"/></xf><xf numFmtId="164"/><xf numFmtId="9"/></cellXfs></styleSheet>`,
  "xl/sharedStrings.xml": `<?xml version="1.0"?><sst><si><t>제목</t></si><si><t>1234</t></si></sst>`,
  "xl/worksheets/sheet1.xml": SHEET1,
  "xl/worksheets/sheet2.xml": `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheetData/></worksheet>`,
  "xl/calcChain.xml": `<calcChain/>`,
  "xl/charts/chart1.xml": `<chart>차트</chart>`,
  "xl/vbaProject.bin": Buffer.from([0, 1, 2, 255, 254]),
};
const book = zip(parts);
const S = "매출 & 합계";

const part = (buf: Buffer, name: string) => openZip(buf).read(name)?.toString("utf8") ?? null;
const sheet1 = (edits: Array<[number, number, string]>) =>
  part(
    patchXlsx(book, edits.map(([r, c, value]) => ({ sheet: S, r, c, value }))),
    "xl/worksheets/sheet1.xml"
  )!;

/** The bytes of one entry as stored: header, compressed data and all. */
function stored(buf: Buffer, name: string): Buffer {
  const at = buf.indexOf(Buffer.from(name)) - 30;
  return buf.subarray(at, at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt32LE(at + 18));
}

describe("patchXlsx", () => {
  it("keeps every untouched part byte for byte", () => {
    const out = patchXlsx(book, [{ sheet: S, r: 0, c: 0, value: "새 제목" }]);
    for (const name of ["xl/charts/chart1.xml", "xl/vbaProject.bin", "xl/worksheets/sheet2.xml", "xl/styles.xml", "xl/sharedStrings.xml", "xl/calcChain.xml"]) {
      expect(stored(out, name)).toEqual(stored(book, name));
    }
  });

  it("keeps the style, merges and other rows, and asks Excel to recalculate", () => {
    const xml = sheet1([[0, 0, "새 <제목> & \"x\"\t "]]);
    expect(xml).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">새 &lt;제목&gt; &amp; "x"\t </t></is></c>');
    expect(xml).toContain('<row r="1" ht="30" customHeight="1">');
    expect(xml).toContain('<mergeCell ref="A1:B1"/></mergeCells><drawing r:id="rId1"/>');
    expect(xml.slice(xml.indexOf('<row r="2"'))).toBe(SHEET1.slice(SHEET1.indexOf('<row r="2"')));
    const out = patchXlsx(book, [{ sheet: S, r: 0, c: 0, value: "a" }]);
    expect(part(out, "xl/workbook.xml")).toContain('<calcPr calcId="1" fullCalcOnLoad="1"/>');
  });

  it("writes numbers, dates, percents, booleans and formulas", () => {
    const xml = sheet1([
      [1, 0, "2026-01-02"],
      [1, 1, "25"],
      [0, 2, "=SUM(B2:B4)"],
      [2, 0, "TRUE"],
      [2, 1, "007"],
      [3, 3, "1.5"],
      [4, 3, "1235"],
    ]);
    expect(xml).toContain('<c r="A2" s="2"><v>46024</v></c>');
    expect(xml).toContain('<c r="B2" s="3"><v>0.25</v></c>');
    expect(xml).toContain('<c r="C1" s="1"><f>SUM(B2:B4)</f></c>');
    expect(xml).toContain('<c r="A3" t="b"><v>1</v></c><c r="B3" t="inlineStr">');
    expect(xml).toContain('<c r="D4"><v>1.5</v></c>');
    // Text holding a number stays text.
    expect(xml).toContain('<c r="D5" t="inlineStr"><is><t xml:space="preserve">1235</t></is></c>');
  });

  it("adds missing rows and cells in order and widens the dimension", () => {
    const xml = sheet1([[9, 5, "끝"], [1, 3, "1"]]);
    expect(xml).toMatch(/<c r="C2">.*?<\/c><c r="D2"><v>1<\/v><\/c><\/row>/);
    expect(xml).toMatch(/<\/row><row r="10"><c r="F10" t="inlineStr">.*<\/row><\/sheetData>/);
    expect(xml).toContain('<dimension ref="A1:F10"/>');
  });

  it("clears a value but keeps the style", () => {
    expect(sheet1([[0, 0, ""]])).toContain('<c r="A1" s="1"/>');
  });

  it("gives shared formulas their own copy when the master changes", () => {
    const out = patchXlsx(book, [{ sheet: S, r: 1, c: 2, value: "7" }]);
    const xml = part(out, "xl/worksheets/sheet1.xml")!;
    expect(xml).toContain('<c r="C2"><v>7</v></c>');
    expect(xml).toContain('<c r="C3"><f>B3*$B$2</f><v>1</v></c>');
    expect(xml).toContain('<c r="C4"><f>B4*$B$2</f><v>2</v></c>');
    // The calculation chain named a formula that is gone.
    expect(part(out, "xl/calcChain.xml")).toBeNull();
    expect(part(out, "xl/_rels/workbook.xml.rels")).not.toContain("calcChain");
    expect(part(out, "[Content_Types].xml")).not.toContain("calcChain");
  });

  it("leaves the master alone when a sharing cell changes", () => {
    const xml = sheet1([[2, 2, "9"]]);
    expect(xml).toContain('<f t="shared" ref="C2:C4" si="0">B2*$B$2</f>');
    expect(xml).toContain('<c r="C3"><v>9</v></c>');
  });

  it("refuses to change part of an array formula", () => {
    expect(() => sheet1([[4, 1, "3"]])).toThrow("array");
  });

  it("turns wrap text on for a multi-line value", () => {
    const out = patchXlsx(book, [{ sheet: S, r: 0, c: 0, value: "한\n글" }]);
    expect(part(out, "xl/styles.xml")).toContain(
      '<cellXfs count="5"><xf numFmtId="0"/><xf numFmtId="0" fontId="1"><alignment horizontal="center"/></xf><xf numFmtId="164"/><xf numFmtId="9"/><xf numFmtId="0" fontId="1" applyAlignment="1"><alignment horizontal="center" wrapText="1"/></xf>'
    );
    expect(part(out, "xl/worksheets/sheet1.xml")).toContain('<c r="A1" s="4" t="inlineStr">');
    expect(wrappedCells(out)).toEqual({ [S]: ["A1"] });
    expect(parseWorkbook(out, "a.xlsx").cell(S, 0, 0).input).toBe("한\n글");
  });

  it("splits a column range to set one width", () => {
    const out = patchXlsx(book, [], [{ sheet: S, c: 1, px: 140 }]);
    expect(part(out, "xl/worksheets/sheet1.xml")).toContain(
      '<cols><col min="1" max="1" width="12" customWidth="1" style="0"/><col min="2" max="2" width="20" customWidth="1" style="0"/><col min="3" max="3" width="12" customWidth="1" style="0"/></cols>'
    );
    expect(part(out, "xl/workbook.xml")).toBe(parts["xl/workbook.xml"]);
  });

  it("renames the table column of an edited header", () => {
    const table = zip({
      ...parts,
      "xl/worksheets/_rels/sheet2.xml.rels": rels([["rId1", "table", "../tables/table1.xml"]]),
      "xl/tables/table1.xml": `<table ref="A1:B3"><tableColumns count="2"><tableColumn id="1" name="이름"/><tableColumn id="2" name="수량"/></tableColumns></table>`,
    });
    const out = patchXlsx(table, [{ sheet: "기타", r: 0, c: 1, value: "개수" }]);
    expect(part(out, "xl/tables/table1.xml")).toContain('<tableColumn id="2" name="개수"/>');
    expect(() => patchXlsx(table, [{ sheet: "기타", r: 0, c: 1, value: "이름" }])).toThrow("table_header");
  });

  it("round-trips a workbook written by SheetJS", () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([["품목", "수량"], ["사과", 3]]);
    ws["!merges"] = [{ s: { r: 2, c: 0 }, e: { r: 2, c: 1 } }];
    ws["!cols"] = [{ wpx: 100 }];
    XLSX.utils.book_append_sheet(wb, ws, "시트");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["그대로"]]), "둘");
    const data = Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);
    const out = patchXlsx(
      data,
      [
        { sheet: "시트", r: 1, c: 0, value: "배" },
        { sheet: "시트", r: 1, c: 1, value: "12" },
        { sheet: "시트", r: 3, c: 0, value: "=B2*2" },
      ],
      [{ sheet: "시트", c: 1, px: 210 }]
    );
    const read = parseWorkbook(out, "a.xlsx", { wrap: wrappedCells(out) });
    const shown = read.sheet("시트");
    expect(shown.rows.map((r) => r.cells.map((c) => c.text))).toEqual([["품목", "수량"], ["배", "12"], [""], ["=B2*2", ""]]);
    expect(shown.rows[2]!.cells[0]!.colSpan).toBe(2);
    expect(shown.cols[1]!.width).toBe(210);
    expect(read.sheet("둘").rows[0]!.cells[0]!.text).toBe("그대로");
  });
});

describe("patchDelimited", () => {
  const edit = (r: number, c: number, value: string) => [{ sheet: "Sheet1", r, c, value }];
  const source = '코드,이름,메모\r\n001,"홍,길동",a\r\n002,x,"두\r\n줄"\r\n';

  for (const [label, encoding, bom] of [
    ["utf-8 BOM", "utf8", [0xef, 0xbb, 0xbf]],
    ["utf-16le", "utf16le", [0xff, 0xfe]],
    ["CP949", "cp949", []],
  ] as const) {
    it(`keeps encoding, line endings and untouched fields (${label})`, () => {
      const bytes = (text: string) => Buffer.concat([Buffer.from(bom), Buffer.from(iconv.encode(text, encoding))]);
      const out = patchDelimited(bytes(source), "a.csv", edit(1, 2, "007"));
      expect(out).toEqual(bytes(source.replace('길동",a', '길동",007')));
    });
  }

  it("quotes only when needed and adds rows and fields", () => {
    const out = patchDelimited(Buffer.from("a;b\n1;2"), "a.csv", [...edit(0, 0, 'x;"y'), ...edit(3, 2, "z")]);
    expect(out.toString()).toBe('"x;""y";b\n1;2\n\n;;z');
  });

  it("uses tabs for tsv", () => {
    expect(patchDelimited(Buffer.from("a,b\tc\n"), "a.tsv", edit(0, 1, "d")).toString()).toBe("a,b\td\n");
  });

  it("refuses text the encoding cannot hold", () => {
    const cp949 = Buffer.from(iconv.encode("가,나\n", "cp949"));
    expect(() => patchDelimited(cp949, "a.csv", edit(0, 0, "😀"))).toThrow("unmappable:😀");
  });
});

describe("saveSheet", () => {
  it("asks before overwriting a file that changed, then writes", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "sheet-"));
    const file = path.join(dir, "a.csv");
    const base = Buffer.from("a,b\n");
    writeFileSync(file, base);
    const meta = sheetMeta(file, base) as { version: string };
    const req = { path: file, base, version: meta.version, edits: [{ sheet: "Sheet1", r: 0, c: 0, value: "z" }], widths: [] };
    writeFileSync(file, "other\n");
    expect(await saveSheet(req)).toEqual({ conflict: "changed" });
    expect(readFileSync(file, "utf8")).toBe("other\n");
    expect(await saveSheet({ ...req, force: true })).toMatchObject({ ok: true });
    expect(readFileSync(file, "utf8")).toBe("z,b\n");
    rmSync(file);
    expect(await saveSheet(req)).toEqual({ conflict: "deleted" });
    rmSync(dir, { recursive: true });
  });
});

describe("cell input", () => {
  it("reads typed text like Excel", () => {
    expect(parseInput("1,200", { kind: "thousands" })).toEqual({ type: "number", value: 1200 });
    expect(parseInput("1234567890123456789")).toEqual({ type: "string", value: "1234567890123456789" });
    expect(parseInput("'=a")).toEqual({ type: "string", value: "=a" });
    expect(parseInput("2026-02-30", { kind: "date" })).toEqual({ type: "string", value: "2026-02-30" });
  });

  it("moves relative references only", () => {
    expect(shiftFormula(`A1+$B$2+C$3+"A1"+'A1 시트'!D4+LOG10(E5)+SUM(F:F)`, 1, 1)).toBe(
      `B2+$B$2+D$3+"A1"+'A1 시트'!E5+LOG10(F6)+SUM(G:G)`
    );
  });
});
