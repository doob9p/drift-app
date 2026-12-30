/** Editor text files: detect the encoding, decode, and save back in the same one. */
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import iconv from "iconv-lite";

export const TEXT_ENCODINGS = [
  "utf8",
  "utf16le",
  "utf16be",
  "cp949",
  "shiftjis",
  "eucjp",
  "gbk",
  "big5",
  "windows1252",
] as const;
export type TextEncodingId = (typeof TEXT_ENCODINGS)[number];

export type DecodedText = {
  text: string;
  encoding: TextEncodingId;
  bom: boolean;
  /** Saving the text would not give the same bytes back: do not let it be saved. */
  lossy: boolean;
};

const BOMS: Partial<Record<TextEncodingId, Buffer>> = {
  utf8: Buffer.from([0xef, 0xbb, 0xbf]),
  utf16le: Buffer.from([0xff, 0xfe]),
  utf16be: Buffer.from([0xfe, 0xff]),
};

export function isTextEncoding(value: unknown): value is TextEncodingId {
  return (TEXT_ENCODINGS as readonly unknown[]).includes(value);
}

export function looksBinary(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 8000));
  if (sample.includes(0)) return true;
  let weird = 0;
  for (const b of sample) {
    if (b === 9 || b === 10 || b === 13) continue;
    if (b < 32) weird += 1;
  }
  return weird > sample.length * 0.05;
}

function bomEncoding(buf: Buffer): TextEncodingId | null {
  // FF FE 00 00 is UTF-32, which is not supported.
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0xfffe0000) return null;
  for (const id of ["utf8", "utf16le", "utf16be"] as const) {
    const bom = BOMS[id]!;
    if (buf.subarray(0, bom.length).equals(bom)) return id;
  }
  return null;
}

function rawDecode(buf: Buffer, encoding: TextEncodingId): string {
  return iconv.decode(buf, encoding, { stripBOM: false });
}

function withBom(data: Buffer, encoding: TextEncodingId, bom: boolean): Buffer {
  const mark = bom ? BOMS[encoding] : undefined;
  return mark ? Buffer.concat([mark, data]) : data;
}

function decodeAs(buf: Buffer, encoding: TextEncodingId): DecodedText {
  const mark = BOMS[encoding];
  const bom = !!mark && buf.subarray(0, mark.length).equals(mark);
  const text = rawDecode(bom ? buf.subarray(mark!.length) : buf, encoding);
  const lossy = !withBom(rawEncode(text, encoding), encoding, bom).equals(buf);
  return { text, encoding, bom, lossy };
}

/** iconv-lite's types say Uint8Array. */
function rawEncode(text: string, encoding: TextEncodingId): Buffer {
  return Buffer.from(iconv.encode(text, encoding));
}

/**
 * Without a BOM, Korean text is told apart from other 8-bit text by its
 * everyday Hangul syllables (KS X 1001). Japanese bytes read as CP949 give
 * jamo, Greek and syllables of the extension area instead. Distinct characters
 * are counted, so a banner of one box-drawing character does not outweigh them.
 */
function looksKorean(text: string): boolean {
  const distinct = [...new Set(text)].filter((ch) => ch.codePointAt(0)! >= 0x80);
  const common = distinct.filter((ch) => {
    const c = ch.codePointAt(0)!;
    if (c < 0xac00 || c > 0xd7a3) return false;
    const [lead, trail] = rawEncode(ch, "cp949");
    return lead! >= 0xb0 && lead! <= 0xc8 && trail! >= 0xa1;
  });
  return common.length > 0 && common.length >= distinct.length * 0.5;
}

/** `forced` = the user picked it in "reopen with encoding". */
export function decodeText(buf: Buffer, forced?: TextEncodingId): DecodedText | { binary: true } {
  if (forced) return decodeAs(buf, forced);
  const marked = bomEncoding(buf);
  if (marked) {
    const out = decodeAs(buf, marked);
    return looksBinary(Buffer.from(out.text.slice(0, 8000), "utf8")) ? { binary: true } : out;
  }
  if (looksBinary(buf)) return { binary: true };
  if (isUtf8(buf)) return { text: buf.toString("utf8"), encoding: "utf8", bom: false, lossy: false };
  const korean = decodeAs(buf, "cp949");
  if (!korean.lossy && looksKorean(korean.text)) return korean;
  const western = decodeAs(buf, "windows1252");
  return western.lossy ? korean : western;
}

export function encodeText(
  text: string,
  encoding: TextEncodingId,
  bom: boolean,
): { data: Buffer } | { unmappable: string } {
  const data = rawEncode(text, encoding);
  if (!encoding.startsWith("utf") && rawDecode(data, encoding) !== text) {
    for (const ch of text) {
      if (rawDecode(rawEncode(ch, encoding), encoding) !== ch) return { unmappable: ch };
    }
  }
  return { data: withBom(data, encoding, bom) };
}

/** Identifies the bytes a document was read from or saved as. */
export function contentVersion(buf: Buffer): string {
  return createHash("sha1").update(buf).digest("hex");
}

/**
 * May `next` replace what is on disk now? `current` is null when the file is
 * gone. Nothing to ask when the disk still holds what was read, or already
 * holds what is being saved.
 */
export function saveConflict(
  current: Buffer | null,
  expectedVersion: string,
  next: Buffer,
): "changed" | "deleted" | null {
  if (current === null) return "deleted";
  if (current.equals(next) || contentVersion(current) === expectedVersion) return null;
  return "changed";
}
