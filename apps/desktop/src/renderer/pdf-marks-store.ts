import type { PdfCardInk, PdfCardNote, PdfCardRef } from "./board-types";

/** Marks kept per PDF path so reopening a closed PDF card brings them back. */
export type SavedPdfMarks = {
  /** pdf.js content fingerprint; a changed file drops its marks. */
  fp: string;
  /** Last saved or restored (ms). */
  at: number;
  notes?: PdfCardNote[];
  ink?: PdfCardInk[];
  refs?: PdfCardRef[];
};

const KEY = "drift.pdfMarks.v1";
const MAX_ENTRIES = 50;
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

function readAll(): Record<string, SavedPdfMarks> {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, SavedPdfMarks>) : {};
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, SavedPdfMarks>): void {
  const now = Date.now();
  const kept = Object.entries(all)
    .filter(([, v]) => v && now - v.at <= MAX_AGE_MS)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX_ENTRIES);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Storage full or unavailable: marks simply aren't kept.
  }
}

export function savePdfMarks(
  path: string,
  fp: string,
  marks: { notes?: PdfCardNote[]; ink?: PdfCardInk[]; refs?: PdfCardRef[] }
): void {
  const all = readAll();
  if (!marks.notes?.length && !marks.ink?.length && !marks.refs?.length) {
    if (!(path in all)) return;
    delete all[path];
  } else {
    all[path] = { fp, at: Date.now(), notes: marks.notes, ink: marks.ink, refs: marks.refs };
  }
  writeAll(all);
}

/** Saved marks for this path, or null. A different fingerprint discards them. */
export function loadPdfMarks(path: string, fp: string): SavedPdfMarks | null {
  const all = readAll();
  const hit = all[path];
  if (!hit) return null;
  if (hit.fp !== fp) {
    delete all[path];
    writeAll(all);
    return null;
  }
  hit.at = Date.now();
  writeAll(all);
  return hit;
}
