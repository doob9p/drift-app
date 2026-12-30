import iconv from "iconv-lite";
import { describe, expect, it } from "vitest";
import {
  contentVersion,
  decodeText,
  encodeText,
  saveConflict,
  TEXT_ENCODINGS,
  type DecodedText,
} from "../electron/text-encoding.js";
import { ENCODING_CHOICES, encodingLabel } from "../src/renderer/editor-encodings.js";

const decoded = (buf: Buffer, forced?: DecodedText["encoding"]) => {
  const out = decodeText(buf, forced);
  if ("binary" in out) throw new Error("binary");
  return out;
};

const enc = (text: string, encoding: string) => Buffer.from(iconv.encode(text, encoding));

const roundTrip = (buf: Buffer) => {
  const d = decoded(buf);
  const e = encodeText(d.text, d.encoding, d.bom);
  if ("unmappable" in e) throw new Error(e.unmappable);
  expect(e.data.equals(buf)).toBe(true);
  return d;
};

const KOREAN = "안녕하세요 똠방각하 뷁 // 주석\r\nconst a = 1;\r\n";

describe("text encoding", () => {
  it("detects CP949, including extended Hangul, and saves the same bytes", () => {
    const buf = enc(KOREAN, "cp949");
    // 똠 and 뷁 exist only in the CP949 extension of EUC-KR.
    expect([...iconv.encode("똠", "cp949")]).toEqual([0x8c, 0x63]);
    const d = roundTrip(buf);
    expect(d).toMatchObject({ encoding: "cp949", bom: false, lossy: false, text: KOREAN });
  });

  it("keeps UTF-8, with or without BOM", () => {
    expect(roundTrip(Buffer.from(KOREAN))).toMatchObject({ encoding: "utf8", bom: false });
    const withBom = roundTrip(Buffer.from(`\ufeff${KOREAN}`));
    expect(withBom).toMatchObject({ encoding: "utf8", bom: true, text: KOREAN });
  });

  it("reads UTF-16 LE and BE by their BOM", () => {
    const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(KOREAN, "utf16le")]);
    const be = Buffer.from(le).swap16();
    expect(roundTrip(le)).toMatchObject({ encoding: "utf16le", bom: true, text: KOREAN });
    expect(roundTrip(be)).toMatchObject({ encoding: "utf16be", bom: true, text: KOREAN });
  });

  it("does not take Latin-1 or Japanese text for Korean", () => {
    expect(roundTrip(enc("café au lait, déjà vu\n", "windows1252")).encoding).toBe("windows1252");
    for (const encoding of ["shiftjis", "eucjp"]) {
      for (const text of ["こんにちは、世界。テストです。\n", "設定ファイルを読み込みます。エラーが発生しました。\n"]) {
        expect(decoded(enc(text, encoding)).encoding).not.toBe("cp949");
      }
    }
  });

  it("still finds Korean under a box-drawing banner", () => {
    const text = `// ${"─".repeat(60)}\n// 설정을 읽는다\n`;
    expect(roundTrip(enc(text, "cp949")).encoding).toBe("cp949");
  });

  it("leaves binary files alone", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    expect(decodeText(png)).toEqual({ binary: true });
    expect(decodeText(Buffer.from([0xff, 0xfe, 0, 0, 0x41, 0, 0, 0]))).toEqual({ binary: true });
    expect(decodeText(Buffer.from([0xff, 0xfe, 0, 0, 1, 0, 2, 0]))).toEqual({ binary: true });
  });

  it("reopens with a picked encoding and marks a lossy read", () => {
    const buf = enc(KOREAN, "cp949");
    expect(decoded(buf, "utf8").lossy).toBe(true);
    expect(decoded(buf, "cp949")).toMatchObject({ text: KOREAN, lossy: false });
  });

  it("refuses characters the encoding cannot hold", () => {
    expect(encodeText("가 😀", "cp949", false)).toEqual({ unmappable: "😀" });
    expect(encodeText("한글", "windows1252", false)).toEqual({ unmappable: "한" });
    expect("data" in encodeText("😀", "utf16le", true)).toBe(true);
  });

  it("has a menu label for every encoding", () => {
    expect(ENCODING_CHOICES.map((c) => c.id)).toEqual([...TEXT_ENCODINGS]);
    expect(encodingLabel("utf8", true)).toBe("UTF-8 BOM");
  });
});

describe("save conflict", () => {
  const read = Buffer.from("a");
  const version = contentVersion(read);
  const next = Buffer.from("mine");

  it("saves quietly when the disk holds what was read, or already what is saved", () => {
    expect(saveConflict(Buffer.from("a"), version, next)).toBeNull();
    expect(saveConflict(Buffer.from("mine"), version, next)).toBeNull();
  });

  it("asks when the file changed or is gone", () => {
    expect(saveConflict(Buffer.from("theirs"), version, next)).toBe("changed");
    expect(saveConflict(null, version, next)).toBe("deleted");
  });
});
