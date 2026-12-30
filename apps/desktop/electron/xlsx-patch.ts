/**
 * Change cells and column widths of an xlsx / xlsm by editing its XML in place.
 * Styles, charts, macros and every other part stay as they are.
 */
import path from "node:path";
import {
  builtinFmtKind,
  colIndex,
  colName,
  fmtKind,
  looksNumber,
  parseInput,
  shiftFormula,
  type CellValue,
  type FmtKind,
  type SheetEdit,
  type SheetWidth,
} from "../src/shared/sheet-input";
import { openZip } from "./zip-patch";

/* ── Small XML helpers (no parser: untouched text must stay byte for byte) ── */

const ATTRS = `(?:[^<>"']|"[^"]*"|'[^']*')*`;

/** Every `<name …/>` or `<name …>…</name>` (any namespace prefix; not nested). */
function elements(xml: string, name: string): Array<{ start: number; end: number; xml: string }> {
  const open = new RegExp(`<((?:[\\w.-]+:)?${name})(?=[\\s/>])${ATTRS}>`, "g");
  const out: Array<{ start: number; end: number; xml: string }> = [];
  for (let m = open.exec(xml); m; m = open.exec(xml)) {
    let end = open.lastIndex;
    if (!m[0].endsWith("/>")) {
      const close = `</${m[1]}>`;
      const at = xml.indexOf(close, end);
      if (at < 0) throw new Error("unsupported");
      end = at + close.length;
    }
    out.push({ start: m.index, end, xml: xml.slice(m.index, end) });
    open.lastIndex = end;
  }
  return out;
}

const element = (xml: string, name: string) => elements(xml, name)[0];
const openTag = (xml: string): string => new RegExp(`^<${ATTRS}>`).exec(xml)![0];
const tagPrefix = (xml: string): string => /^<([\w.-]+:)?/.exec(xml)![1] ?? "";
const inner = (xml: string): string => {
  const open = openTag(xml);
  return open.endsWith("/>") ? "" : xml.slice(open.length, xml.lastIndexOf("</"));
};

const unescapeXml = (s: string): string =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
    e[0] === "#"
      ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
      : ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[e]!
  );

const escapeXml = (s: string): string =>
  s
    // Characters XML cannot hold at all.
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#13;");

/** Excel reads "_x0041_" as an escape: keep it literal. */
const cellString = (s: string): string => escapeXml(s.replace(/_(?=x[0-9a-fA-F]{4}_)/g, "_x005F_"));

function attr(xml: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(openTag(xml));
  return m ? unescapeXml(m[1] ?? m[2]!) : undefined;
}

/** Set (or with `null` remove) an attribute of the element's own tag. */
function setAttr(xml: string, name: string, value: string | null): string {
  const open = openTag(xml);
  const re = new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`);
  const next = value === null ? "" : ` ${name}="${escapeXml(value).replace(/"/g, "&quot;")}"`;
  const tag = re.test(open)
    ? open.replace(re, () => next)
    : open.replace(/\s*\/?>$/, (close) => next + close);
  return tag + xml.slice(open.length);
}

const splice = (s: string, start: number, end: number, text: string): string =>
  s.slice(0, start) + text + s.slice(end);

/** Put children into an element that may be self-closing. */
function setInner(xml: string, children: string): string {
  const open = openTag(xml);
  const name = /^<([^\s/>]+)/.exec(open)![1]!;
  return `${open.replace(/\s*\/>$/, ">")}${children}</${name}>`;
}

/* ── Workbook ── */

type Sheet = { name: string; part: string };

function relations(read: (n: string) => string | null, part: string) {
  const file = path.posix.join(path.posix.dirname(part), "_rels", `${path.posix.basename(part)}.rels`);
  const xml = read(file);
  if (xml === null) return { file, xml: "", list: [] };
  const list = elements(xml, "Relationship").map((r) => {
    const target = attr(r.xml, "Target") ?? "";
    return {
      ...r,
      id: attr(r.xml, "Id") ?? "",
      type: (attr(r.xml, "Type") ?? "").split("/").pop()!,
      part: target.startsWith("/") ? target.slice(1) : path.posix.join(path.posix.dirname(part), target),
    };
  });
  return { file, xml, list };
}

function openWorkbook(data: Buffer) {
  const zip = openZip(data);
  const changes = new Map<string, Buffer | null>();
  const read = (name: string): string | null => {
    const hit = changes.get(name);
    if (hit !== undefined) return hit?.toString("utf8") ?? null;
    const raw = zip.read(name);
    if (raw && raw[0] === 0xff && raw[1] === 0xfe) throw new Error("unsupported");
    return raw?.toString("utf8") ?? null;
  };
  const write = (name: string, xml: string): void => {
    changes.set(name, Buffer.from(xml, "utf8"));
  };

  const main = relations(read, "").list.find((r) => r.type === "officeDocument")?.part ?? "xl/workbook.xml";
  const workbook = read(main);
  if (workbook === null) throw new Error("unsupported");
  const rels = relations(read, main);
  const sheets: Sheet[] = elements(workbook, "sheet").map((s) => {
    const id = /\s[\w.-]+:id\s*=\s*["']([^"']*)["']/.exec(s.xml)?.[1];
    const rel = rels.list.find((r) => r.id === id);
    return { name: attr(s.xml, "name") ?? "", part: rel?.part ?? "" };
  });
  const partOf = (type: string) => rels.list.find((r) => r.type === type)?.part;
  const pr = element(workbook, "workbookPr");
  const date1904 = /^(1|true)$/.test((pr && attr(pr.xml, "date1904")) ?? "");

  return { zip, changes, read, write, main, rels, sheets, partOf, date1904 };
}

/* ── Styles ── */

function openStyles(xml: string | null) {
  const block = xml === null ? undefined : element(xml, "cellXfs");
  const xfs = block ? elements(inner(block.xml), "xf").map((x) => x.xml) : [];
  const codes = new Map<number, string>();
  if (xml !== null) {
    const fmts = element(xml, "numFmts");
    for (const f of fmts ? elements(fmts.xml, "numFmt") : []) {
      codes.set(Number(attr(f.xml, "numFmtId")), attr(f.xml, "formatCode") ?? "");
    }
  }
  const added = new Map<number, number>();
  let changed = false;

  const wraps = (s: number): boolean => {
    const align = xfs[s] ? element(xfs[s]!, "alignment") : undefined;
    return !!align && /^(1|true)$/.test(attr(align.xml, "wrapText") ?? "");
  };

  return {
    wraps,
    kind(s: number): FmtKind {
      const id = Number((xfs[s] && attr(xfs[s]!, "numFmtId")) ?? 0);
      const code = codes.get(id);
      return code === undefined ? builtinFmtKind(id) : fmtKind(code);
    },
    /** The style `s` with "wrap text" on, added when the file has none. */
    wrapped(s: number): number {
      const base = xfs[s];
      if (base === undefined || wraps(s)) return s;
      const hit = added.get(s);
      if (hit !== undefined) return hit;
      const p = tagPrefix(base);
      const align = element(base, "alignment");
      const xf = align
        ? splice(base, align.start, align.end, setAttr(align.xml, "wrapText", "1"))
        : setInner(base, `<${p}alignment wrapText="1"/>${inner(base)}`);
      added.set(s, xfs.length);
      changed = true;
      return xfs.push(setAttr(xf, "applyAlignment", "1")) - 1;
    },
    /** The new styles.xml, or null when nothing was added. */
    xml(): string | null {
      if (!changed || !block) return null;
      return splice(xml!, block.start, block.end, setAttr(setInner(block.xml, xfs.join("")), "count", String(xfs.length)));
    },
  };
}

/* ── Sheet data ── */

type Cell = { c: number; xml: string };
type Row = { r: number; before: string; xml: string };

function parseRows(data: string): { rows: Row[]; tail: string } {
  let last = 0;
  let r = -1;
  const rows = elements(data, "row").map((el) => {
    const n = attr(el.xml, "r");
    r = n ? Number(n) - 1 : r + 1;
    const row = { r, before: data.slice(last, el.start), xml: el.xml };
    last = el.end;
    return row;
  });
  return { rows, tail: data.slice(last) };
}

/** Cells of a row, with the `r` written on each so inserting cannot shift them. */
function rowCells(row: Row): { cells: Cell[]; rest: string } {
  const body = inner(row.xml);
  let last = 0;
  let c = -1;
  let rest = "";
  const cells = elements(body, "c").map((el) => {
    const ref = attr(el.xml, "r");
    c = ref ? colIndex(ref.replace(/\d+$/, "")) : c + 1;
    rest += body.slice(last, el.start);
    last = el.end;
    return { c, xml: ref ? el.xml : setAttr(el.xml, "r", `${colName(c)}${row.r + 1}`) };
  });
  return { cells, rest: rest + body.slice(last) };
}

function cellXml(p: string, ref: string, old: string | undefined, style: number, value: CellValue): string {
  let cell = old ? openTag(old).replace(/\s*\/?>$/, "/>") : `<${p}c r="${ref}"/>`;
  for (const name of ["t", "cm", "vm"]) cell = setAttr(cell, name, null);
  cell = setAttr(cell, "s", style ? String(style) : null);
  const tag = (name: string, text: string, extra = "") => `<${p}${name}${extra}>${text}</${p}${name}>`;
  switch (value.type) {
    case "blank":
      return cell;
    case "number":
      return setInner(cell, tag("v", String(value.value)));
    case "bool":
      return setInner(setAttr(cell, "t", "b"), tag("v", value.value ? "1" : "0"));
    case "formula":
      return setInner(cell, tag("f", escapeXml(value.value)));
    case "string":
      return setInner(
        setAttr(cell, "t", "inlineStr"),
        tag("is", tag("t", cellString(value.value), ' xml:space="preserve"'))
      );
  }
}

const inRef = (ref: string, r: number, c: number) => {
  const [a, b = a] = ref.split(":");
  const at = (s: string) => {
    const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(s)!;
    return { r: Number(m[2]) - 1, c: colIndex(m[1]!) };
  };
  const from = at(a!);
  const to = at(b!);
  return {
    hit: r >= from.r && r <= to.r && c >= from.c && c <= to.c,
    single: from.r === to.r && from.c === to.c,
    from,
    to,
  };
};

/** Cells with `<f>` in the given rows, for shared and array formulas. */
function formulas(rows: Row[]) {
  const out: Array<{ row: Row; c: number; f: string }> = [];
  for (const row of rows) {
    if (!/<(?:[\w.-]+:)?f[\s/>]/.test(row.xml)) continue;
    for (const cell of rowCells(row).cells) {
      const f = element(cell.xml, "f");
      if (f) out.push({ row, c: cell.c, f: f.xml });
    }
  }
  return out;
}

/** Give every cell that shares the formula of (r, c) its own copy of it. */
function unshare(rows: Row[], row: Row, c: number, f: string): void {
  const si = attr(f, "si");
  const text = unescapeXml(inner(f));
  for (const other of formulas(rows)) {
    if (attr(other.f, "t") !== "shared" || attr(other.f, "si") !== si) continue;
    if (other.row === row && other.c === c) continue;
    const p = tagPrefix(other.f);
    const own = `<${p}f>${escapeXml(shiftFormula(text, other.row.r - row.r, other.c - c))}</${p}f>`;
    replaceCell(other.row, other.c, (xml) => {
      const at = element(xml!, "f")!;
      return splice(xml!, at.start, at.end, own);
    });
  }
}

/** Replace or insert one cell of a row. */
function replaceCell(row: Row, c: number, make: (old: string | undefined) => string | null): void {
  const { cells, rest } = rowCells(row);
  const at = cells.findIndex((x) => x.c >= c);
  const found = at >= 0 && cells[at]!.c === c;
  const xml = make(found ? cells[at]!.xml : undefined);
  if (xml === null) return;
  if (found) cells[at] = { c, xml };
  else cells.splice(at < 0 ? cells.length : at, 0, { c, xml });
  // `spans` is only a hint and may now be wrong.
  row.xml = setInner(setAttr(row.xml, "spans", null), cells.map((x) => x.xml).join("") + rest);
}

function patchCols(sheet: string, widths: SheetWidth[]): string {
  const data = element(sheet, "sheetData")!;
  const p = tagPrefix(data.xml);
  const block = element(sheet, "cols");
  let cols = (block ? elements(block.xml, "col") : []).map((el) => ({
    min: Number(attr(el.xml, "min")),
    max: Number(attr(el.xml, "max")),
    xml: el.xml,
  }));
  const ranged = (xml: string, min: number, max: number) => ({
    min,
    max,
    xml: setAttr(setAttr(xml, "min", String(min)), "max", String(max)),
  });
  for (const { c, px } of widths) {
    const n = c + 1;
    const old = cols.find((x) => x.min <= n && n <= x.max);
    let xml = old?.xml ?? `<${p}col/>`;
    xml = setAttr(ranged(xml, n, n).xml, "width", String(Math.round((px / 7) * 10000) / 10000));
    xml = setAttr(setAttr(xml, "customWidth", "1"), "bestFit", null);
    cols = cols.filter((x) => x !== old);
    if (old && old.min < n) cols.push(ranged(old.xml, old.min, n - 1));
    if (old && old.max > n) cols.push(ranged(old.xml, n + 1, old.max));
    cols.push({ min: n, max: n, xml });
  }
  cols.sort((a, b) => a.min - b.min);
  const next = `<${p}cols>${cols.map((x) => x.xml).join("")}</${p}cols>`;
  return block ? splice(sheet, block.start, block.end, next) : splice(sheet, data.start, data.start, next);
}

export function patchXlsx(data: Buffer, edits: SheetEdit[], widths: SheetWidth[] = []): Buffer {
  const book = openWorkbook(data);
  const stylesPart = book.partOf("styles");
  const styles = openStyles(stylesPart ? book.read(stylesPart) : null);
  let shared: string[] | null = null;
  const sharedString = (i: number): string => {
    const part = book.partOf("sharedStrings");
    shared ??= elements((part && book.read(part)) || "", "si").map((si) =>
      elements(si.xml.replace(/<(?:[\w.-]+:)?rPh[\s\S]*?<\/(?:[\w.-]+:)?rPh>/g, ""), "t")
        .map((t) => unescapeXml(inner(t.xml)))
        .join("")
    );
    return shared[i] ?? "";
  };
  let dropCalcChain = false;

  for (const name of new Set([...edits, ...widths].map((e) => e.sheet))) {
    const part = book.sheets.find((s) => s.name === name)?.part;
    let sheet = part ? book.read(part) : null;
    if (sheet === null) throw new Error("unsupported");
    const block = element(sheet, "sheetData");
    if (!block) throw new Error("unsupported");
    const p = tagPrefix(block.xml);
    const { rows, tail } = parseRows(inner(block.xml));
    const cols = element(sheet, "cols");
    const colStyles = (cols ? elements(cols.xml, "col") : []).map((el) => ({
      min: Number(attr(el.xml, "min")),
      max: Number(attr(el.xml, "max")),
      s: Number(attr(el.xml, "style") ?? 0),
    }));
    const tables = relations(book.read, part!).list.filter((r) => r.type === "table");
    const mine = edits.filter((e) => e.sheet === name);

    // Part of a many-cell array formula or data table cannot change alone.
    const blocks = formulas(rows).flatMap((x) => {
      const type = attr(x.f, "t");
      const ref = attr(x.f, "ref");
      return (type === "array" || type === "dataTable") && ref ? [ref] : [];
    });

    for (const { r, c, value } of mine) {
      for (const ref of blocks) {
        const range = inRef(ref, r, c);
        if (range.hit && !range.single) throw new Error("array");
      }

      let at = rows.findIndex((x) => x.r >= r);
      let row = at >= 0 && rows[at]!.r === r ? rows[at]! : undefined;
      if (!row) {
        if (value === "") continue;
        if (at < 0) at = rows.length;
        // Rows without a number take it from their place: write it down first.
        for (const x of rows) if (!attr(x.xml, "r")) x.xml = setAttr(x.xml, "r", String(x.r + 1));
        row = { r, before: "", xml: `<${p}row r="${r + 1}"/>` };
        rows.splice(at, 0, row);
      }
      const old = rowCells(row).cells.find((x) => x.c === c)?.xml;
      const rowStyle = /^(1|true)$/.test(attr(row.xml, "customFormat") ?? "") ? Number(attr(row.xml, "s") ?? 0) : 0;
      let style = old
        ? Number(attr(old, "s") ?? 0)
        : rowStyle || (colStyles.find((x) => x.min <= c + 1 && c + 1 <= x.max)?.s ?? 0);

      const type = old ? attr(old, "t") : undefined;
      const f = old ? element(old, "f")?.xml : undefined;
      let wasText: string | undefined;
      if (old && !f && type === "s") wasText = sharedString(Number(inner(element(old, "v")?.xml ?? "<v/>")));
      if (old && type === "inlineStr") {
        wasText = elements(old, "t").map((t) => unescapeXml(inner(t.xml))).join("");
      }
      let next = parseInput(value, {
        kind: styles.kind(style),
        keepText: wasText !== undefined && looksNumber(wasText),
        date1904: book.date1904,
      });

      for (const table of tables) {
        let xml = book.read(table.part);
        const root = xml === null ? undefined : element(xml, "table");
        if (!root || attr(root.xml, "headerRowCount") === "0") continue;
        const range = inRef(attr(root.xml, "ref")!, r, c);
        if (!range.hit || r !== range.from.r) continue;
        // A table's column names must match its header cells or Excel repairs the file.
        const columns = elements(xml!, "tableColumn");
        const column = columns[c - range.from.c];
        const text = value.replace(/^'/, "").replace(/\r\n?/g, "\n");
        const taken = columns.some(
          (x) => x !== column && attr(x.xml, "name")?.toLowerCase() === text.toLowerCase()
        );
        if (!column || !text || taken) throw new Error("table_header");
        book.write(table.part, splice(xml!, column.start, column.end, setAttr(column.xml, "name", text)));
        next = { type: "string", value: text };
      }

      if (next.type === "string" && next.value.includes("\n")) style = styles.wrapped(style);
      if (f && attr(f, "t") === "shared" && attr(f, "ref")) unshare(rows, row, c, f);
      if (f || next.type === "formula") dropCalcChain = true;
      // Nothing to write for clearing a cell that is not there.
      if (!old && next.type === "blank" && !style) continue;
      replaceCell(row, c, (prev) => cellXml(p, `${colName(c)}${r + 1}`, prev, style, next));
    }

    if (mine.length) {
      const body = rows.map((x) => x.before + x.xml).join("") + tail;
      sheet = splice(sheet, block.start, block.end, setInner(block.xml, body));
      const dim = element(sheet, "dimension");
      const ref = dim && attr(dim.xml, "ref");
      if (dim && ref) {
        const { from, to } = inRef(ref, 0, 0);
        const filled = mine.filter((e) => e.value !== "");
        const min = (a: number, list: number[]) => list.reduce((x, y) => Math.min(x, y), a);
        const max = (a: number, list: number[]) => list.reduce((x, y) => Math.max(x, y), a);
        const a = `${colName(min(from.c, filled.map((e) => e.c)))}${min(from.r, filled.map((e) => e.r)) + 1}`;
        const b = `${colName(max(to.c, filled.map((e) => e.c)))}${max(to.r, filled.map((e) => e.r)) + 1}`;
        sheet = splice(sheet, dim.start, dim.end, setAttr(dim.xml, "ref", a === b ? a : `${a}:${b}`));
      }
    }
    const resized = widths.filter((w) => w.sheet === name);
    if (resized.length) sheet = patchCols(sheet, resized);
    book.write(part!, sheet);
  }

  const styleXml = styles.xml();
  if (styleXml !== null) book.write(stylesPart!, styleXml);

  if (edits.length) {
    let workbook = book.read(book.main)!;
    const calc = element(workbook, "calcPr");
    if (calc) {
      workbook = splice(workbook, calc.start, calc.end, setAttr(calc.xml, "fullCalcOnLoad", "1"));
    } else {
      // calcPr sits after sheets and defined names.
      const prev =
        element(workbook, "definedNames") ??
        element(workbook, "externalReferences") ??
        element(workbook, "functionGroups") ??
        element(workbook, "sheets")!;
      workbook = splice(workbook, prev.end, prev.end, `<${tagPrefix(prev.xml)}calcPr fullCalcOnLoad="1"/>`);
    }
    book.write(book.main, workbook);
  }

  const chain = book.partOf("calcChain");
  if (dropCalcChain && chain && book.zip.names.includes(chain)) {
    book.changes.set(chain, null);
    const rel = book.rels.list.find((r) => r.type === "calcChain")!;
    book.write(book.rels.file, splice(book.rels.xml, rel.start, rel.end, ""));
    const types = book.read("[Content_Types].xml");
    const override = types && elements(types, "Override").find((o) => attr(o.xml, "PartName") === `/${chain}`);
    if (override) book.write("[Content_Types].xml", splice(types!, override.start, override.end, ""));
  }

  return book.zip.write(book.changes);
}

/** Cells that hold text and have "wrap text" on, per sheet. */
export function wrappedCells(data: Buffer): Record<string, string[]> {
  const book = openWorkbook(data);
  const part = book.partOf("styles");
  const styles = openStyles(part ? book.read(part) : null);
  const out: Record<string, string[]> = {};
  const wrap = new Map<string, boolean>();
  for (const sheet of book.sheets) {
    const xml = sheet.part ? book.read(sheet.part) : null;
    if (xml === null) continue;
    const refs: string[] = [];
    // A flat scan: this runs on every load.
    for (const m of xml.matchAll(/<(?:[\w.-]+:)?c\s([^<>]*?)(?<!\/)>/g)) {
      const s = /(?:^|\s)s="(\d+)"/.exec(m[1]!)?.[1];
      if (!s) continue;
      if (!wrap.has(s)) wrap.set(s, styles.wraps(Number(s)));
      const ref = wrap.get(s) && /(?:^|\s)r="([A-Z]+\d+)"/.exec(m[1]!)?.[1];
      if (ref) refs.push(ref);
      if (refs.length >= 20_000) break;
    }
    if (refs.length) out[sheet.name] = refs;
  }
  return out;
}
