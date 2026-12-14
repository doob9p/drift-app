/**
 * Page-by-page visual diff between two PDF versions.
 *
 * Both versions are rendered to grayscale at the same width, pages are paired
 * (allowing a few inserted / removed pages), and differing pixels are grouped
 * into boxes. Works for image-only PDFs (planning decks printed as pictures)
 * as well as text PDFs, since it compares what the page looks like.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";

/** Box in page fractions (0–1), origin top-left. */
export type PdfBox = { x: number; y: number; w: number; h: number };

export type PdfPageDiff = {
  /** 1-based page in the new version. */
  page: number;
  /** Matching page in the old version, or null when the page is new. */
  oldPage: number | null;
  boxes: PdfBox[];
};

export type PdfDiffResult = {
  pages: PdfPageDiff[];
  /** Old pages with no counterpart in the new version. */
  removed: number[];
  newTotal: number;
  oldTotal: number;
};

const RENDER_W = 640;
const SIG = 24; // signature grid for page pairing
const CELL = 8; // px cell for grouping changed pixels
const PIXEL_DELTA = 40; // largest R/G/B difference counted as changed
const CELL_MIN = 6; // changed pixels for a cell to count

/** Page pixels: RGB (3 bytes per pixel) for diffing, gray signature for pairing. */
type Gray = { w: number; h: number; rgb: Uint8ClampedArray; sig: Float32Array };

async function renderGray(doc: PDFDocumentProxy, page: number): Promise<Gray> {
  const p = await doc.getPage(page);
  const base = p.getViewport({ scale: 1 });
  const viewport = p.getViewport({ scale: RENDER_W / base.width });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await p.render({ canvas, viewport }).promise;
  const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const n = canvas.width * canvas.height;
  const gray = new Uint8ClampedArray(n);
  const rgb = new Uint8ClampedArray(n * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) {
    rgb[j * 3] = rgba[i]!;
    rgb[j * 3 + 1] = rgba[i + 1]!;
    rgb[j * 3 + 2] = rgba[i + 2]!;
    gray[j] = (rgba[i]! * 77 + rgba[i + 1]! * 150 + rgba[i + 2]! * 29) >> 8;
  }
  p.cleanup();
  return { w: canvas.width, h: canvas.height, rgb, sig: signature(gray, canvas.width, canvas.height) };
}

function signature(px: Uint8ClampedArray, w: number, h: number): Float32Array {
  const sig = new Float32Array(SIG * SIG);
  const cnt = new Float32Array(SIG * SIG);
  for (let y = 0; y < h; y++) {
    const gy = Math.min(SIG - 1, Math.floor((y / h) * SIG));
    for (let x = 0; x < w; x++) {
      const gx = Math.min(SIG - 1, Math.floor((x / w) * SIG));
      sig[gy * SIG + gx] += px[y * w + x]!;
      cnt[gy * SIG + gx] += 1;
    }
  }
  for (let i = 0; i < sig.length; i++) sig[i] = cnt[i] ? sig[i]! / cnt[i]! : 255;
  return sig;
}

function sigDistance(a: Float32Array, b: Float32Array): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i]! - b[i]!);
  return d / a.length; // mean gray difference, 0–255
}

/** Changed regions of `b` vs `a` as page-fraction boxes. */
export function diffBoxes(a: Gray, b: Gray): PdfBox[] {
  const w = b.w;
  const h = b.h;
  const cols = Math.ceil(w / CELL);
  const rows = Math.ceil(h / CELL);
  const cells = new Uint8Array(cols * rows);
  // Old page may have a different height: sample it at the same relative row.
  for (let y = 0; y < h; y++) {
    const ay = a.h === h ? y : Math.min(a.h - 1, Math.round((y / h) * a.h));
    const cy = Math.floor(y / CELL);
    for (let x = 0; x < w; x++) {
      const ax = a.w === w ? x : Math.min(a.w - 1, Math.round((x / w) * a.w));
      const bi = (y * w + x) * 3;
      const ai = (ay * a.w + ax) * 3;
      if (
        Math.abs(b.rgb[bi]! - a.rgb[ai]!) > PIXEL_DELTA ||
        Math.abs(b.rgb[bi + 1]! - a.rgb[ai + 1]!) > PIXEL_DELTA ||
        Math.abs(b.rgb[bi + 2]! - a.rgb[ai + 2]!) > PIXEL_DELTA
      ) {
        const c = cy * cols + Math.floor(x / CELL);
        if (cells[c]! < 255) cells[c]! += 1;
      }
    }
  }
  // Connected components over changed cells (8-neighbour, 1-cell gap bridged).
  const on = (cx: number, cy: number): boolean =>
    cx >= 0 && cy >= 0 && cx < cols && cy < rows && cells[cy * cols + cx]! >= CELL_MIN;
  const seen = new Uint8Array(cols * rows);
  const boxes: Array<{ x0: number; y0: number; x1: number; y1: number; n: number }> = [];
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if (!on(cx, cy) || seen[cy * cols + cx]) continue;
      const stack = [cx, cy];
      seen[cy * cols + cx] = 1;
      const b0 = { x0: cx, y0: cy, x1: cx, y1: cy, n: 0 };
      while (stack.length) {
        const y = stack.pop()!;
        const x = stack.pop()!;
        b0.n++;
        b0.x0 = Math.min(b0.x0, x);
        b0.x1 = Math.max(b0.x1, x);
        b0.y0 = Math.min(b0.y0, y);
        b0.y1 = Math.max(b0.y1, y);
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (!on(nx, ny) || seen[ny * cols + nx]) continue;
            seen[ny * cols + nx] = 1;
            stack.push(nx, ny);
          }
        }
      }
      if (b0.n >= 2) boxes.push(b0);
    }
  }
  // Merge boxes that overlap or nearly touch, so one edit is one box.
  const PAD = 3;
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const p = boxes[i]!;
        const q = boxes[j]!;
        if (
          p.x0 - PAD <= q.x1 &&
          q.x0 - PAD <= p.x1 &&
          p.y0 - PAD <= q.y1 &&
          q.y0 - PAD <= p.y1
        ) {
          p.x0 = Math.min(p.x0, q.x0);
          p.y0 = Math.min(p.y0, q.y0);
          p.x1 = Math.max(p.x1, q.x1);
          p.y1 = Math.max(p.y1, q.y1);
          p.n += q.n;
          boxes.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  const M = 1; // one cell of margin around each box
  return boxes
    .sort((p, q) => p.y0 - q.y0 || p.x0 - q.x0)
    .slice(0, 30)
    .map((b0) => {
      const x = Math.max(0, (b0.x0 - M) * CELL);
      const y = Math.max(0, (b0.y0 - M) * CELL);
      const x1 = Math.min(w, (b0.x1 + 1 + M) * CELL);
      const y1 = Math.min(h, (b0.y1 + 1 + M) * CELL);
      return { x: x / w, y: y / h, w: (x1 - x) / w, h: (y1 - y) / h };
    });
}

async function pageWords(doc: PDFDocumentProxy, page: number): Promise<Set<string>> {
  const p = await doc.getPage(page);
  const content = await p.getTextContent();
  const words = new Set<string>();
  for (const item of content.items) {
    if (!("str" in item)) continue;
    for (const w of item.str.toLowerCase().split(/[^\p{L}\p{N}]+/u)) if (w) words.add(w);
  }
  return words;
}

/** Share of words two pages have in common (0–1); null when either has no text. */
function wordSimilarity(a: Set<string>, b: Set<string>): number | null {
  if (a.size < 4 || b.size < 4) return null;
  let common = 0;
  for (const w of a) if (b.has(w)) common++;
  return common / (a.size + b.size - common);
}

/**
 * Diff `newDoc` against `oldDoc`. Pages are paired in order; a new page may
 * match an old page up to 3 positions away (inserted / removed pages). A page
 * whose best match is still very different counts as new.
 */
export async function diffPdfs(
  oldDoc: PDFDocumentProxy,
  newDoc: PDFDocumentProxy,
  onProgress?: (done: number, total: number) => void
): Promise<PdfDiffResult> {
  const oldGray = new Map<number, Gray>();
  const getOld = async (n: number): Promise<Gray> => {
    let g = oldGray.get(n);
    if (!g) {
      g = await renderGray(oldDoc, n);
      oldGray.set(n, g);
    }
    return g;
  };
  const oldWords = new Map<number, Set<string>>();
  const getOldWords = async (n: number): Promise<Set<string>> => {
    let w = oldWords.get(n);
    if (!w) {
      w = await pageWords(oldDoc, n);
      oldWords.set(n, w);
    }
    return w;
  };
  const pages: PdfPageDiff[] = [];
  const usedOld = new Set<number>();
  let offset = 0; // running shift between old and new numbering
  const NEW_PAGE_SIG = 40; // mean gray diff above which pages don't match
  for (let p = 1; p <= newDoc.numPages; p++) {
    const g = await renderGray(newDoc, p);
    const words = await pageWords(newDoc, p);
    // Score candidates: shared words when both pages have text (pages with the
    // same layout look alike), otherwise how alike the pages look.
    let best: number | null = null;
    let bestScore = -Infinity;
    let bestD = Infinity;
    let textual = false;
    const center = p + offset;
    for (let d = 0; d <= 3; d++) {
      for (const cand of d === 0 ? [center] : [center + d, center - d]) {
        if (cand < 1 || cand > oldDoc.numPages || usedOld.has(cand)) continue;
        const dist = sigDistance((await getOld(cand)).sig, g.sig);
        const sim = wordSimilarity(words, await getOldWords(cand));
        // Text match dominates; nearer candidates win ties.
        const score = sim != null ? sim * 1000 - d : -dist - d * 0.01;
        if (score > bestScore) {
          bestScore = score;
          best = cand;
          bestD = dist;
          textual = sim != null;
        }
      }
    }
    const textMiss = textual && bestScore < 300; // under ~30% shared words
    if (best == null || textMiss || (!textual && bestD > NEW_PAGE_SIG)) {
      pages.push({ page: p, oldPage: null, boxes: [{ x: 0, y: 0, w: 1, h: 1 }] });
    } else {
      usedOld.add(best);
      offset = best - p;
      const boxes = bestD < 0.05 ? [] : diffBoxes(await getOld(best), g);
      pages.push({ page: p, oldPage: best, boxes });
      // Free memory for old pages we can no longer pair with.
      for (const k of oldGray.keys()) if (k < best - 3) oldGray.delete(k);
    }
    onProgress?.(p, newDoc.numPages);
  }
  const removed: number[] = [];
  for (let o = 1; o <= oldDoc.numPages; o++) if (!usedOld.has(o)) removed.push(o);
  return { pages, removed, newTotal: newDoc.numPages, oldTotal: oldDoc.numPages };
}
