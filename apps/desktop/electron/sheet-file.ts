/** Read the extras a sheet card needs, and write its edits back to the file. */
import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { writeFileAtomic } from "@drift/core";
import {
  detectDelimiter,
  encodeField,
  parseDelimited,
  type SheetEdit,
  type SheetWidth,
} from "../src/shared/sheet-input";
import { contentVersion, decodeText, encodeText, saveConflict } from "./text-encoding";
import { patchXlsx, wrappedCells } from "./xlsx-patch";

export type SheetMeta = {
  version: string;
  /** csv / tsv decoded with the editor's encoding detection. */
  text?: string;
  readonly?: boolean;
  /** xlsx: cells with "wrap text", per sheet. */
  wrap?: Record<string, string[]>;
};

export type SheetSaveRequest = {
  path: string;
  /** The bytes the card loaded; edits are applied to these. */
  base: Uint8Array;
  version: string;
  edits: SheetEdit[];
  widths: SheetWidth[];
  force?: boolean;
};

export type SheetSaveResult =
  | ({ ok: true; data: Uint8Array } & SheetMeta)
  | { conflict: "changed" | "deleted" }
  | { error: string };

const DELIMITED = /\.(csv|tsv)$/i;
const ZIPPED = /\.(xlsx|xlsm)$/i;

export function sheetMeta(path: string, data: Buffer): SheetMeta | { error: string } {
  const version = contentVersion(data);
  if (DELIMITED.test(path)) {
    const decoded = decodeText(data);
    if ("binary" in decoded) return { error: "binary" };
    return { version, text: decoded.text, readonly: decoded.lossy };
  }
  if (!ZIPPED.test(path)) return { version, readonly: true };
  try {
    return { version, wrap: wrappedCells(data) };
  } catch {
    // Unreadable as a zip (encrypted, say): show what the reader can, read-only.
    return { version, readonly: true };
  }
}

export function patchDelimited(data: Buffer, path: string, edits: SheetEdit[]): Buffer {
  const decoded = decodeText(data);
  if ("binary" in decoded || decoded.lossy) throw new Error("unsupported");
  const { text, encoding, bom } = decoded;
  const delim = detectDelimiter(text, path);
  const records = parseDelimited(text, delim);
  // Excel's "sep=" line is not a row of the sheet.
  const head = /^sep=./.test(text) && /\.csv$/i.test(path) ? 1 : 0;
  const eol = records.find((r) => r.eol)?.eol ?? "\r\n";
  const ended = records.at(-1)?.eol !== "";
  for (const { r, c, value } of edits) {
    const at = r + head;
    if (value === "" && records[at]?.raw[c] === undefined) continue;
    while (records.length <= at) {
      const last = records.at(-1);
      if (last) last.eol ||= eol;
      records.push({ raw: [""], eol: ended ? eol : "" });
    }
    const raw = records[at]!.raw;
    while (raw.length <= c) raw.push("");
    raw[c] = encodeField(value.replace(/\r\n?|\n/g, eol), delim, raw[c]!.startsWith('"'));
  }
  const out = encodeText(records.map((r) => r.raw.join(delim) + r.eol).join(""), encoding, bom);
  if ("unmappable" in out) throw new Error(`unmappable:${out.unmappable}`);
  return out.data;
}

export async function saveSheet(req: SheetSaveRequest): Promise<SheetSaveResult> {
  const { path } = req;
  if (!DELIMITED.test(path) && !ZIPPED.test(path)) return { error: "readonly" };
  try {
    const base = Buffer.from(req.base);
    const next = DELIMITED.test(path)
      ? patchDelimited(base, path, req.edits)
      : patchXlsx(base, req.edits, req.widths);
    const current = await readFile(path).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return null;
      throw err;
    });
    if (!req.force) {
      const conflict = saveConflict(current, req.version, next);
      if (conflict) return { conflict };
    }
    // The rename of an atomic write would replace a write-protected file too.
    if (current) await access(path, constants.W_OK);
    await writeFileAtomic(path, next);
    const meta = sheetMeta(path, next);
    return "error" in meta ? meta : { ok: true, data: new Uint8Array(next), ...meta };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
