/**
 * Spreadsheet bytes (xlsx / xls / csv / tsv) → plain rows for the board's sheet
 * card. No DOM here. Read-only: formulas are not recalculated, the value saved
 * in the file is shown.
 */
import * as XLSX from "xlsx";
import * as cpexcel from "xlsx/dist/cpexcel.full.mjs";

// Legacy .xls files store Korean/Japanese text in a code page.
XLSX.set_cptable(cpexcel);

/** Rows / columns / cells drawn per sheet (a plain HTML table gets slow beyond this). */
export const SHEET_MAX_ROWS = 2000;
export const SHEET_MAX_COLS = 100;
export const SHEET_MAX_CELLS = 50_000;

export type SheetCell = {
  text: string;
  /** Right-aligned like Excel does for numbers and dates. */
  num?: boolean;
  colSpan?: number;
  rowSpan?: number;
};

export type SheetData = {
  name: string;
  /** Column headers ("A", "B"…) of the visible columns, with width in px. */
  cols: Array<{ label: string; width: number }>;
  /** Visible rows; `cells` skips positions covered by a merge. */
  rows: Array<{ n: number; cells: SheetCell[] }>;
  /** Size of the sheet in the file when only part of it is shown. */
  truncated?: { rows: number; cols: number };
};

export type Workbook = {
  sheetNames: string[];
  sheet: (name: string) => SheetData;
};

const DEFAULT_COL_PX = 72;

/** CSV from Korean Excel is often CP949, not UTF-8. */
function decodeText(data: Uint8Array): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder("utf-16le").decode(data);
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder("utf-16be").decode(data);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return new TextDecoder("euc-kr").decode(data);
  }
}

export function parseWorkbook(data: Uint8Array, path: string): Workbook {
  const options: XLSX.ParsingOptions = {
    sheetRows: SHEET_MAX_ROWS,
    cellStyles: true, // column widths, hidden rows / columns
    sheetStubs: true, // formulas saved without a value
  };
  const delimited = /\.(csv|tsv)$/i.test(path);
  const wb = delimited
    ? // raw: keep "001" and long ids exactly as written.
      XLSX.read(decodeText(data), {
        ...options,
        type: "string",
        raw: true,
        ...(/\.tsv$/i.test(path) ? { FS: "\t" } : {}),
      })
    : XLSX.read(data, { ...options, type: "array" });

  const hidden = new Set(
    (wb.Workbook?.Sheets ?? []).filter((s) => s.Hidden).map((s) => s.name)
  );
  const visible = wb.SheetNames.filter((n) => !hidden.has(n));
  const sheetNames = visible.length ? visible : wb.SheetNames;
  const cache = new Map<string, SheetData>();

  return {
    sheetNames,
    sheet(name) {
      const hit = cache.get(name);
      if (hit) return hit;
      const built = buildSheet(name, wb.Sheets[name]);
      cache.set(name, built);
      return built;
    },
  };
}

function buildSheet(name: string, ws: XLSX.WorkSheet | undefined): SheetData {
  if (!ws?.["!ref"]) return { name, cols: [], rows: [] };
  const shown = XLSX.utils.decode_range(ws["!ref"]);
  // "!fullref" is set when sheetRows cut the sheet.
  const full = XLSX.utils.decode_range((ws["!fullref"] as string | undefined) ?? ws["!ref"]);

  const colIdx: number[] = [];
  for (let c = 0; c <= shown.e.c && colIdx.length < SHEET_MAX_COLS; c++) {
    if (!ws["!cols"]?.[c]?.hidden) colIdx.push(c);
  }
  const maxRows = Math.min(
    SHEET_MAX_ROWS,
    Math.floor(SHEET_MAX_CELLS / Math.max(1, colIdx.length))
  );
  const rowIdx: number[] = [];
  let r = 0;
  for (; r <= shown.e.r && rowIdx.length < maxRows; r++) {
    if (!ws["!rows"]?.[r]?.hidden) rowIdx.push(r);
  }

  // Merges, expressed over the visible rows / columns.
  const spans = new Map<string, { colSpan: number; rowSpan: number; from: string }>();
  const covered = new Set<string>();
  for (const merge of ws["!merges"] ?? []) {
    const rs = rowIdx.filter((i) => i >= merge.s.r && i <= merge.e.r);
    const cs = colIdx.filter((i) => i >= merge.s.c && i <= merge.e.c);
    if (!rs.length || !cs.length) continue;
    const anchor = `${rs[0]}:${cs[0]}`;
    spans.set(anchor, {
      colSpan: cs.length,
      rowSpan: rs.length,
      // The text lives in the merge's first cell, even when that one is hidden.
      from: XLSX.utils.encode_cell(merge.s),
    });
    for (const i of rs) for (const j of cs) covered.add(`${i}:${j}`);
    covered.delete(anchor);
  }

  const rows = rowIdx.map((ri) => {
    const cells: SheetCell[] = [];
    for (const ci of colIdx) {
      const key = `${ri}:${ci}`;
      if (covered.has(key)) continue;
      const span = spans.get(key);
      const cell = ws[span?.from ?? XLSX.utils.encode_cell({ r: ri, c: ci })] as
        | XLSX.CellObject
        | undefined;
      const out: SheetCell = { text: cellText(cell) };
      if (cell?.t === "n" || cell?.t === "d") out.num = true;
      if (span && span.colSpan > 1) out.colSpan = span.colSpan;
      if (span && span.rowSpan > 1) out.rowSpan = span.rowSpan;
      cells.push(out);
    }
    return { n: ri + 1, cells };
  });

  const cols = colIdx.map((ci) => {
    const info = ws["!cols"]?.[ci];
    const px = info?.wpx ?? (info?.wch ? info.wch * 7 + 5 : DEFAULT_COL_PX);
    return { label: XLSX.utils.encode_col(ci), width: Math.round(Math.min(600, Math.max(24, px))) };
  });

  const cut = r <= full.e.r || (colIdx.at(-1) ?? 0) < full.e.c && colIdx.length >= SHEET_MAX_COLS;
  return {
    name,
    cols,
    rows,
    ...(cut ? { truncated: { rows: full.e.r + 1, cols: full.e.c + 1 } } : {}),
  };
}

function cellText(cell: XLSX.CellObject | undefined): string {
  if (!cell) return "";
  if (cell.t === "z" || cell.v === undefined) return cell.f ? `=${cell.f}` : "";
  return cell.w ?? String(cell.v);
}
