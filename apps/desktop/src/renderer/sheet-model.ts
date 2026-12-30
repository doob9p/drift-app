/**
 * Spreadsheet bytes (xlsx / xls / csv / tsv) → plain rows for the board's sheet
 * card. No DOM here. Formulas are not recalculated: the value saved in the
 * file is shown. Edits are kept by the card as typed text on top of this.
 */
import * as XLSX from "xlsx";
import * as cpexcel from "xlsx/dist/cpexcel.full.mjs";
import {
  colName,
  detectDelimiter,
  fieldValue,
  fmtKind,
  looksNumber,
  numberInput,
  parseDelimited,
  parseInput,
} from "../shared/sheet-input.js";

// Legacy .xls files store Korean/Japanese text in a code page.
XLSX.set_cptable(cpexcel);

/** Rows / columns / cells drawn per sheet (a plain HTML table gets slow beyond this). */
export const SHEET_MAX_ROWS = 2000;
export const SHEET_MAX_COLS = 100;
export const SHEET_MAX_CELLS = 50_000;

/** Empty rows / columns after the data, so there is somewhere to type. */
const PAD_ROWS = 20;
const PAD_COLS = 4;
const MIN_ROWS = 30;
const MIN_COLS = 8;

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
  cols: Array<{ label: string; width: number; c: number }>;
  /**
   * Visible rows; `cells` skips positions covered by a merge. `at[i]` is the
   * visible column of `cells[i]`, `src[i]` the cell of the file it stands for.
   */
  rows: Array<{ n: number; cells: SheetCell[]; at: number[]; src: Array<{ r: number; c: number }> }>;
  /** Size of the sheet in the file when only part of it is shown. */
  truncated?: { rows: number; cols: number };
};

export type CellInfo = {
  /** The text to edit: the formula, or the value as typed. */
  input: string;
  text: string;
  num: boolean;
  wrap: boolean;
  /** Part of a many-cell array formula. */
  locked: boolean;
  formula?: string;
};

/** Cell edits of one sheet: "r:c" → typed text. */
export type CellEdits = ReadonlyMap<string, string>;

export type Workbook = {
  sheetNames: string[];
  sheet: (name: string, view?: { edits?: CellEdits; pad?: boolean }) => SheetData;
  cell: (name: string, r: number, c: number) => CellInfo;
  /** How an edited cell looks. */
  preview: (name: string, r: number, c: number, value: string) => { text: string; num: boolean };
};

export type WorkbookMeta = { text?: string; wrap?: Record<string, string[]> };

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

function delimitedSheet(text: string, path: string): XLSX.WorkBook {
  const records = parseDelimited(text, detectDelimiter(text, path));
  if (/\.csv$/i.test(path) && /^sep=./.test(text)) records.shift();
  const rows = records.slice(0, SHEET_MAX_ROWS);
  // Values stay as written: "001" and long ids are not numbers here.
  const ws = XLSX.utils.aoa_to_sheet(
    rows.map((r) => r.raw.map((raw) => fieldValue(raw) || null))
  );
  const cols = records.reduce((n, r) => Math.max(n, r.raw.length), 0);
  if (records.length) {
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: cols - 1 } });
    if (records.length > rows.length) {
      ws["!fullref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: records.length - 1, c: cols - 1 } });
    }
  }
  return { SheetNames: ["Sheet1"], Sheets: { Sheet1: ws } };
}

export function parseWorkbook(data: Uint8Array, path: string, meta: WorkbookMeta = {}): Workbook {
  const delimited = /\.(csv|tsv)$/i.test(path);
  const wb = delimited
    ? delimitedSheet(meta.text ?? decodeText(data), path)
    : XLSX.read(data, {
        type: "array",
        sheetRows: SHEET_MAX_ROWS,
        cellStyles: true, // column widths, hidden rows / columns
        cellNF: true, // number format of each cell
        sheetStubs: true, // formulas saved without a value
      });

  const hidden = new Set(
    (wb.Workbook?.Sheets ?? []).filter((s) => s.Hidden).map((s) => s.name)
  );
  const visible = wb.SheetNames.filter((n) => !hidden.has(n));
  const sheetNames = visible.length ? visible : wb.SheetNames;
  const cache = new Map<string, SheetData>();
  const wraps = new Map(Object.entries(meta.wrap ?? {}).map(([n, refs]) => [n, new Set(refs)]));
  const date1904 = !!wb.Workbook?.WBProps?.date1904;
  const at = (name: string, r: number, c: number): XLSX.CellObject | undefined =>
    wb.Sheets[name]?.[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;

  const cell = (name: string, r: number, c: number): CellInfo => {
    const found = at(name, r, c);
    const text = cellText(found);
    let input = text;
    if (found?.f) input = `=${found.f}`;
    else if (found?.t === "n" && typeof found.v === "number") {
      input = numberInput(found.v, fmtKind(found.z as string), date1904);
    } else if (found?.t === "b") input = found.v ? "TRUE" : "FALSE";
    else if (found?.t === "s") input = String(found.v ?? "");
    const range = found?.F ? XLSX.utils.decode_range(found.F as string) : null;
    return {
      input,
      text,
      num: found?.t === "n" || found?.t === "d",
      wrap: wraps.get(name)?.has(XLSX.utils.encode_cell({ r, c })) ?? false,
      locked: !!range && (range.s.r !== range.e.r || range.s.c !== range.e.c),
      ...(found?.f ? { formula: found.f } : {}),
    };
  };

  return {
    sheetNames,
    sheet(name, view) {
      const hit = view ? undefined : cache.get(name);
      if (hit) return hit;
      const built = buildSheet(name, wb.Sheets[name], view);
      if (!view) cache.set(name, built);
      return built;
    },
    cell,
    preview(name, r, c, value) {
      if (delimited) return { text: value, num: false };
      const found = at(name, r, c);
      const z = (found?.z as string | undefined) ?? "General";
      const parsed = parseInput(value, {
        kind: fmtKind(z),
        keepText: found?.t === "s" && !found.f && looksNumber(String(found.v ?? "")),
        date1904,
      });
      if (parsed.type === "number") {
        return { text: XLSX.SSF.format(z, parsed.value, { date1904 }), num: true };
      }
      if (parsed.type === "bool") return { text: parsed.value ? "TRUE" : "FALSE", num: false };
      if (parsed.type === "formula") return { text: `=${parsed.value}`, num: false };
      return { text: parsed.type === "string" ? parsed.value : "", num: false };
    },
  };
}

function buildSheet(
  name: string,
  ws: XLSX.WorkSheet | undefined,
  view: { edits?: CellEdits; pad?: boolean } = {}
): SheetData {
  const edited = [...(view.edits?.keys() ?? [])].map((k) => k.split(":").map(Number) as [number, number]);
  if (!ws || (!ws["!ref"] && !view.pad && !edited.length)) return { name, cols: [], rows: [] };
  const empty = { s: { r: 0, c: 0 }, e: { r: -1, c: -1 } };
  const shown = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : empty;
  // "!fullref" is set when sheetRows cut the sheet.
  const fullRef = (ws["!fullref"] as string | undefined) ?? ws["!ref"];
  const full = fullRef ? XLSX.utils.decode_range(fullRef) : empty;

  // Room to type in, unless rows / columns of the file are being left out there.
  const endR = edited.reduce((n, [r]) => Math.max(n, r), shown.e.r);
  const endC = edited.reduce((n, [, c]) => Math.max(n, c), shown.e.c);
  const lastR = view.pad && full.e.r <= shown.e.r ? Math.max(endR + PAD_ROWS, MIN_ROWS - 1) : endR;
  const lastC = view.pad ? Math.max(endC + PAD_COLS, MIN_COLS - 1) : endC;

  const colIdx: number[] = [];
  for (let c = 0; c <= lastC && colIdx.length < SHEET_MAX_COLS; c++) {
    if (!ws["!cols"]?.[c]?.hidden) colIdx.push(c);
  }
  const maxRows = Math.min(
    SHEET_MAX_ROWS,
    Math.floor(SHEET_MAX_CELLS / Math.max(1, colIdx.length))
  );
  const rowIdx: number[] = [];
  let r = 0;
  for (; r <= lastR && rowIdx.length < maxRows; r++) {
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
    const at: number[] = [];
    const src: Array<{ r: number; c: number }> = [];
    colIdx.forEach((ci, i) => {
      const key = `${ri}:${ci}`;
      if (covered.has(key)) return;
      const span = spans.get(key);
      const from = span ? XLSX.utils.decode_cell(span.from) : { r: ri, c: ci };
      const cell = ws[XLSX.utils.encode_cell(from)] as XLSX.CellObject | undefined;
      const out: SheetCell = { text: cellText(cell) };
      if (cell?.t === "n" || cell?.t === "d") out.num = true;
      if (span && span.colSpan > 1) out.colSpan = span.colSpan;
      if (span && span.rowSpan > 1) out.rowSpan = span.rowSpan;
      cells.push(out);
      at.push(i);
      src.push(from);
    });
    return { n: ri + 1, cells, at, src };
  });

  const cols = colIdx.map((ci) => {
    const info = ws["!cols"]?.[ci];
    // Excel draws a width unit as 7px (the reader guesses 6 for some files).
    const px = info?.width ? info.width * 7 : (info?.wpx ?? (info?.wch ? info.wch * 7 + 5 : DEFAULT_COL_PX));
    return { label: colName(ci), width: Math.round(Math.min(600, Math.max(24, px))), c: ci };
  });

  // Rows / columns that hold data but are not drawn.
  const cut =
    (r <= full.e.r && (full.e.r > shown.e.r || rowIdx.length >= maxRows)) ||
    ((colIdx.at(-1) ?? 0) < full.e.c && colIdx.length >= SHEET_MAX_COLS);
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
