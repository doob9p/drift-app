/**
 * What typed text means in a cell, shared by the sheet card (renderer) and the
 * file writer (main). No DOM, no Node.
 */

export type FmtKind = "general" | "date" | "percent" | "thousands" | "text";

export type CellValue =
  | { type: "blank" }
  | { type: "number"; value: number }
  | { type: "bool"; value: boolean }
  | { type: "string"; value: string }
  | { type: "formula"; value: string };

export type SheetEdit = { sheet: string; r: number; c: number; value: string };
export type SheetWidth = { sheet: string; c: number; px: number };

/** Kind of an Excel number format code. */
export function fmtKind(code: string | number | undefined): FmtKind {
  if (typeof code !== "string" || code === "General") return "general";
  if (code === "@") return "text";
  const bare = code.replace(/"[^"]*"|\[[^\]]*\]|[\\_*]./g, "");
  if (bare.includes("%")) return "percent";
  if (/[ymdhs]/i.test(bare)) return "date";
  return bare.includes("#,#") ? "thousands" : "general";
}

/** Built-in number format ids of xlsx (custom ones come with their code). */
export function builtinFmtKind(id: number): FmtKind {
  if ((id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58)) {
    return "date";
  }
  if (id === 9 || id === 10) return "percent";
  if (id === 3 || id === 4 || (id >= 37 && id <= 44)) return "thousands";
  return id === 49 ? "text" : "general";
}

const DAY = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 30);
/** Days between the 1900 and 1904 date systems. */
const SHIFT_1904 = 1462;

function toSerial(text: string, date1904: boolean): number | null {
  const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (time) {
    const [h, m, s] = [+time[1]!, +time[2]!, +(time[3] ?? 0)];
    return h < 24 && m < 60 && s < 60 ? (h * 3600 + m * 60 + s) / 86400 : null;
  }
  const hit = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
  if (!hit) return null;
  const [y, mo, d, h, m, s] = hit.slice(1).map((v) => +(v ?? 0)) as number[];
  const at = Date.UTC(y!, mo! - 1, d!);
  const back = new Date(at);
  if (back.getUTCMonth() !== mo! - 1 || back.getUTCDate() !== d || h! > 23 || m! > 59 || s! > 59) return null;
  const serial = (at - EPOCH) / DAY + (h! * 3600 + m! * 60 + s!) / 86400 - (date1904 ? SHIFT_1904 : 0);
  return serial >= 0 ? serial : null;
}

function fromSerial(serial: number, date1904: boolean): string {
  const ms = Math.round(serial * 86400) * 1000;
  const iso = new Date(EPOCH + ms + (date1904 ? SHIFT_1904 * DAY : 0)).toISOString();
  const time = iso.slice(11, 19).replace(/:00$/, "");
  if (!date1904 && serial < 1) return time;
  return ms % DAY === 0 ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${time}`;
}

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

export const looksNumber = (text: string): boolean => NUMBER.test(text.trim());

/** `keepText`: the cell already holds a number as text, so it stays text. */
export function parseInput(
  raw: string,
  opts: { kind?: FmtKind; keepText?: boolean; date1904?: boolean } = {}
): CellValue {
  const text = raw.replace(/\r\n?/g, "\n");
  const kind = opts.kind ?? "general";
  const string: CellValue = { type: "string", value: text };
  if (text === "") return { type: "blank" };
  if (text.startsWith("'")) return { type: "string", value: text.slice(1) };
  if (kind === "text") return string;
  if (text.startsWith("=") && text.length > 1) return { type: "formula", value: text.slice(1) };
  if (opts.keepText) return string;
  const t = text.trim();
  if (/^(true|false)$/i.test(t)) return { type: "bool", value: t.toLowerCase() === "true" };
  if (kind === "date") {
    const serial = toSerial(t, !!opts.date1904);
    if (serial !== null) return { type: "number", value: serial };
  }
  let body = t;
  let percent = false;
  if (kind === "percent") {
    // Excel reads "25" and "25%" typed into a percent cell the same way.
    percent = true;
    body = body.replace(/\s*%$/, "");
  }
  if (kind === "thousands" && /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(body)) body = body.replace(/,/g, "");
  // Codes and long ids stay as written.
  if (!NUMBER.test(body) || /^[+-]?0\d/.test(body) || /^[+-]?\d{16,}$/.test(body)) return string;
  const value = Number(body);
  if (!Number.isFinite(value)) return string;
  return { type: "number", value: percent ? Number((value / 100).toPrecision(15)) : value };
}

/** A stored number as the text to edit. */
export function numberInput(value: number, kind: FmtKind, date1904 = false): string {
  if (kind === "date" && value >= 0 && value < 2_958_466) return fromSerial(value, date1904);
  if (kind === "percent") return `${Number((value * 100).toPrecision(15))}%`;
  return String(Number(value.toPrecision(15)));
}

export function colName(c: number): string {
  let out = "";
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}

export function colIndex(name: string): number {
  let n = 0;
  for (const ch of name.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

/** Move the relative references of a formula, as copying it in Excel does. */
export function shiftFormula(formula: string, dr: number, dc: number): string {
  const col = (abs: string, name: string): string => {
    if (abs) return abs + name;
    const c = colIndex(name) + dc;
    return c < 0 || c > 16383 ? "#REF!" : colName(c);
  };
  const row = (abs: string, n: string): string => {
    if (abs) return abs + n;
    const r = Number(n) + dr;
    return r < 1 || r > 1048576 ? "#REF!" : String(r);
  };
  // Strings, quoted sheet names and [structured refs] are left alone.
  const token =
    /("(?:[^"]|"")*"|'(?:[^']|'')*'|\[[^\]]*\])|(?<![\p{L}\p{N}_.$])(?:(\$?)([A-Za-z]{1,3})(\$?)([0-9]+)|(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})|(\$?)([0-9]+):(\$?)([0-9]+))(?![\p{L}\p{N}_(!.])/gu;
  return formula.replace(token, (all, skip, a1, c1, a2, r1, b1, x1, b2, x2, d1, y1, d2, y2) => {
    if (skip) return all;
    if (c1) return col(a1, c1) + row(a2, r1);
    if (x1) return `${col(b1, x1)}:${col(b2, x2)}`;
    return `${row(d1, y1)}:${row(d2, y2)}`;
  });
}

/* ── Delimited text (csv / tsv), keeping what was written ── */

export type DelimitedRecord = { raw: string[]; eol: string };

/** Same choice as the workbook reader makes: the most frequent of , tab ; */
export function detectDelimiter(text: string, path: string): string {
  if (/\.tsv$/i.test(path)) return "\t";
  const sep = /^sep=(.)\r?(\n|$)/.exec(text);
  if (sep) return sep[1]!;
  const seen: Record<string, number> = { ",": 0, "\t": 0, ";": 0 };
  let quoted = false;
  for (const ch of text.slice(0, 1024)) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch in seen) seen[ch]! += 1;
  }
  return Object.entries(seen).sort((a, b) => b[1] - a[1])[0]![0];
}

export function parseDelimited(text: string, delim: string): DelimitedRecord[] {
  const records: DelimitedRecord[] = [];
  let raw: string[] = [];
  let start = 0;
  let i = 0;
  const end = (eol: string): void => {
    raw.push(text.slice(start, i));
    records.push({ raw, eol });
    raw = [];
    i += eol.length;
    start = i;
  };
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '"' && i === start) {
      // A quoted field: delimiters and line breaks inside belong to it.
      for (i++; i < text.length; i++) {
        if (text[i] !== '"') continue;
        if (text[i + 1] === '"') i++;
        else break;
      }
      i++;
    } else if (ch === delim) {
      raw.push(text.slice(start, i));
      start = ++i;
    } else if (ch === "\n") end("\n");
    else if (ch === "\r") end(text[i + 1] === "\n" ? "\r\n" : "\r");
    else i++;
  }
  if (start < text.length || raw.length) {
    i = text.length;
    end("");
  }
  return records;
}

export function fieldValue(raw: string): string {
  const hit = /^"((?:[^"]|"")*)("?)([\s\S]*)$/.exec(raw);
  return hit ? hit[1]!.replace(/""/g, '"') + hit[3]! : raw;
}

export function encodeField(value: string, delim: string, wasQuoted = false): string {
  return wasQuoted || value.includes(delim) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
