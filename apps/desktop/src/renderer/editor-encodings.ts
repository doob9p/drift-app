/** Names shown for the ids of electron/text-encoding.ts. */
export const ENCODING_CHOICES = [
  { id: "utf8", label: "UTF-8" },
  { id: "utf16le", label: "UTF-16 LE" },
  { id: "utf16be", label: "UTF-16 BE" },
  { id: "cp949", label: "CP949 (EUC-KR)" },
  { id: "shiftjis", label: "Shift JIS" },
  { id: "eucjp", label: "EUC-JP" },
  { id: "gbk", label: "GBK" },
  { id: "big5", label: "Big5" },
  { id: "windows1252", label: "Windows-1252" },
];

export function encodingLabel(id: string, bom: boolean): string {
  const label = ENCODING_CHOICES.find((c) => c.id === id)?.label ?? id;
  return bom && id === "utf8" ? `${label} BOM` : label;
}
