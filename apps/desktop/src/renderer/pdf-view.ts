/**
 * PDF viewer for board PDF cards (pdf.js).
 *
 * Continuous vertical pages. Only pages near the viewport get a canvas and a
 * text layer (for selection); pages far away are released. Bytes come from
 * the main process over IPC, so no file:// fetch / CSP changes are needed.
 *
 * Image-only pages (decks printed as pictures) get an OCR text layer when the
 * host provides `ocr` (macOS Vision), so text selection and search work there
 * too; a dragged box (or Alt+drag on any page) picks an area as an image.
 * Notes (from Claude or a version diff) are drawn as boxes over the pages.
 */
import {
  GlobalWorkerOptions,
  TextLayer,
  getDocument,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

/** CSS px per PDF point at zoom 1 (pdf.js viewer uses the same 96/72). */
const PX_PER_PT = 96 / 72;
export const PDF_ZOOM_MIN = 0.1;
export const PDF_ZOOM_MAX = 4;
/** Pages rendered beyond the visible ones (each side). */
const RENDER_MARGIN_PX = 1200;
/** Pages further than this from the viewport drop their canvas. */
const RELEASE_MARGIN_PX = 4000;
const PAGE_GAP = 10;
/** Width a page is rendered at for OCR. */
const OCR_RENDER_W = 1800;

/**
 * Open PDF bytes with the options every Drift PDF uses (CJK CMaps and the
 * standard fonts, bundled next to the app, so PDFs that don't embed their
 * Korean fonts still show text).
 */
export function openPdfDocument(data: Uint8Array) {
  const base = document.baseURI;
  return getDocument({
    data,
    cMapUrl: new URL("pdfjs/cmaps/", base).href,
    cMapPacked: true,
    standardFontDataUrl: new URL("pdfjs/standard_fonts/", base).href,
  });
}

/**
 * What the user picked: selected text, or a dragged box captured as a PNG
 * data URL (image pages, or Alt+drag anywhere).
 */
export type PdfSelection = { text: string; page: number; image?: string; box?: PdfBox };

/** Box in page fractions (0–1), origin top-left. */
export type PdfBox = { x: number; y: number; w: number; h: number };

export type PdfNote = {
  id: string;
  page: number;
  note: string;
  box?: PdfBox;
  /** diff = version compare; claude = Claude's note; sent = sent to Claude; user = the user's memo. */
  source?: "diff" | "claude" | "sent" | "user";
};

/** A freehand stroke in page fractions. */
export type PdfInk = {
  id: string;
  page: number;
  tool: "pen" | "hl";
  pts: Array<[number, number]>;
};
export type PdfTool = "pen" | "hl" | "eraser" | "memo";

/** Stroke look shared by the page overlay (CSS) and the page image Claude gets. */
const INK_COLOR = { pen: "#e5534b", hl: "rgba(255, 214, 10, 0.4)" } as const;
const INK_IMG_W = { pen: 0.003, hl: 0.022 } as const;

import { orderOcrLines, type OcrLine } from "./pdf-ocr-order.js";
export type { OcrLine };

export type PdfSearchHit = { page: number; snippet: string };

export type PdfViewer = {
  setZoom: (zoom: number) => void;
  getZoom: () => number;
  /** "fit" = page width fills the card. */
  isFitWidth: () => boolean;
  setFitWidth: () => void;
  goToPage: (page: number) => void;
  getPage: () => number;
  getTotal: () => number;
  /** Page text (native, or OCR on image pages), trimmed. */
  pageText: (page: number, maxChars?: number) => Promise<string>;
  /** True when the page has no native text (it is a picture). */
  isImagePage: (page: number) => Promise<boolean>;
  /** Remove the box selection drawn on a page. */
  clearBox: () => void;
  /** Page rendered to a JPEG data URL (for Claude on image-only pages). */
  pageImage: (page: number, maxWidth?: number) => Promise<string>;
  /** Small render of a page for the page list. */
  thumbnail: (page: number, width: number) => Promise<HTMLCanvasElement | null>;
  setNotes: (notes: PdfNote[]) => void;
  /** Scroll to a note and flash it. */
  focusNote: (id: string) => void;
  /**
   * Show where something is: go to the page, find `quote` in its text and
   * paint a marker sweep with a small tag over it (falls back to `box`).
   * Resolves with where it landed, or found:false when nothing matched.
   */
  locate: (
    page: number,
    o: { quote?: string; box?: PdfBox; label?: string }
  ) => Promise<{ found: boolean; box?: PdfBox }>;
  /** Remove the locate marker. */
  clearLocate: () => void;
  /** Does `quote` appear in the page text? (no scrolling, no marker) */
  hasQuote: (page: number, quote: string) => Promise<boolean>;
  /** Page width cropped by a narrower card? Then fit it to the width again. */
  fitIfCropped: () => void;
  /** Light up a mark on the page (null clears) — pairs with the mark list. */
  litNote: (id: string | null) => void;
  setInk: (ink: PdfInk[]) => void;
  /** Drawing tool; null = normal select / read. */
  setTool: (tool: PdfTool | null) => void;
  /** Find text on every page (OCRs image pages as needed). */
  search: (query: string, onProgress?: (done: number, total: number) => void) => Promise<PdfSearchHit[]>;
  /** Highlight query matches on rendered pages ("" clears). */
  setHighlight: (query: string) => void;
  /** Scroll to the n-th highlighted match on a page. */
  revealHit: (page: number, nth: number) => void;
  getDocument: () => PDFDocumentProxy | null;
  destroy: () => void;
};

type PageSlot = {
  index: number; // 1-based
  el: HTMLElement;
  notesEl: HTMLElement;
  inkEl: SVGSVGElement;
  w: number; // pt at scale 1
  h: number;
  page?: PDFPageProxy;
  rendered: number; // scale rendered at (0 = none)
  task?: RenderTask;
  textLayer?: TextLayer;
};

export function mountPdfViewer(
  scroller: HTMLElement,
  opts: {
    data: Uint8Array;
    page?: number;
    /** undefined = fit width */
    zoom?: number;
    /** OCR a rendered page (PNG data URL); null when unavailable. */
    ocr?: (page: number, png: string) => Promise<OcrLine[] | null>;
    onPage?: (page: number, total: number) => void;
    onZoom?: (zoom: number | undefined) => void;
    onSelection?: (sel: PdfSelection | null, rect: DOMRect | null) => void;
    onNoteClick?: (id: string, rect: DOMRect) => void;
    onNoteHover?: (id: string | null) => void;
    /** The user's strokes changed (drawn or erased). */
    onInk?: (ink: PdfInk[]) => void;
    /** Memo tool: the user clicked a spot (page fractions). */
    onMemo?: (page: number, x: number, y: number) => void;
    onError?: (message: string) => void;
    onReady?: (total: number) => void;
  }
): PdfViewer {
  const pagesEl = document.createElement("div");
  pagesEl.className = "pdf-pages";
  scroller.append(pagesEl);

  let doc: PDFDocumentProxy | null = null;
  let destroyed = false;
  let slots: PageSlot[] = [];
  let fitWidth = opts.zoom == null;
  let zoom = opts.zoom ?? 1;
  let currentPage = Math.max(1, opts.page ?? 1);
  let scheduled = 0;
  let relayoutTimer: number | undefined;
  /**
   * Where the user is reading (page + how far into it). Kept while the card is
   * hidden (minimized / board hidden): a hidden scroller loses its scrollTop,
   * and re-deriving the page from that would jump back to page 1.
   */
  let reading = { page: currentPage, frac: 0 };
  let wasHidden = false;
  let lastTop = 0;
  /** Set by wheel / key / pointer input so a real scroll to the top is kept. */
  let userScrolled = false;
  const isHidden = (): boolean => !scroller.isConnected || scroller.clientHeight === 0;
  let notes: PdfNote[] = [];
  let ink: PdfInk[] = [];
  let tool: PdfTool | null = null;
  let highlight = "";
  /** Native text per page ("" = image page). */
  const nativeText = new Map<number, string>();
  /** OCR lines per page, or a pending promise. */
  const ocrLines = new Map<number, OcrLine[] | Promise<OcrLine[] | null>>();

  const scaleOf = (): number => zoom * PX_PER_PT;

  function computeFitZoom(): number {
    const widest = slots.reduce((m, s) => Math.max(m, s.w), 0) || 612;
    const avail = Math.max(120, scroller.clientWidth - 24);
    return clamp(avail / (widest * PX_PER_PT));
  }

  function layoutSlots(): void {
    const scale = scaleOf();
    for (const s of slots) {
      const ph = Math.floor(s.h * scale);
      s.el.style.width = `${Math.floor(s.w * scale)}px`;
      s.el.style.height = `${ph}px`;
      s.el.style.setProperty("--total-scale-factor", String(scale));
      s.el.style.setProperty("--page-h", `${ph}px`);
    }
  }

  function releaseSlot(s: PageSlot): void {
    s.task?.cancel();
    s.task = undefined;
    s.textLayer?.cancel();
    s.textLayer = undefined;
    s.el.querySelector("canvas")?.remove();
    s.el.querySelector(".textLayer")?.remove();
    s.el.querySelector(".ocrLayer")?.remove();
    s.rendered = 0;
    s.page?.cleanup();
  }

  async function getNativeText(page: number): Promise<string> {
    const known = nativeText.get(page);
    if (known != null) return known;
    if (!doc) return "";
    const p = await doc.getPage(page);
    const content = await p.getTextContent();
    let out = "";
    for (const item of content.items) {
      if ("str" in item) {
        out += item.str;
        if (item.hasEOL) out += "\n";
        else if (item.str && !item.str.endsWith(" ")) out += " ";
      }
    }
    out = out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    nativeText.set(page, out);
    return out;
  }

  async function renderPng(
    page: number,
    width: number,
    type = "image/png",
    quality?: number,
    withInk = false
  ): Promise<string> {
    if (!doc) return "";
    const p = await doc.getPage(page);
    const base = p.getViewport({ scale: 1 });
    const viewport = p.getViewport({ scale: Math.min(4, width / base.width) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await p.render({ canvas, viewport }).promise;
    if (withInk) {
      for (const st of ink) {
        if (st.page !== page || st.pts.length < 1) continue;
        ctx.strokeStyle = INK_COLOR[st.tool];
        ctx.lineWidth = Math.max(1.5, canvas.width * INK_IMG_W[st.tool]);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        st.pts.forEach(([x, y], i) => {
          const px = x * canvas.width;
          const py = y * canvas.height;
          if (i) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
        });
        if (st.pts.length === 1) ctx.lineTo(st.pts[0]![0] * canvas.width + 0.1, st.pts[0]![1] * canvas.height);
        ctx.stroke();
      }
    }
    return canvas.toDataURL(type, quality);
  }

  /** OCR lines for an image page (cached; null when OCR is unavailable). */
  async function getOcr(page: number): Promise<OcrLine[] | null> {
    if (!opts.ocr) return null;
    const known = ocrLines.get(page);
    if (known) return known;
    const job = (async () => {
      const png = await renderPng(page, OCR_RENDER_W);
      if (!png || destroyed) return null;
      const lines = await opts.ocr!(page, png);
      if (lines) ocrLines.set(page, lines);
      else ocrLines.delete(page);
      return lines;
    })();
    ocrLines.set(page, job);
    return job;
  }

  function sortedLines(lines: OcrLine[]): OcrLine[] {
    return orderOcrLines(lines);
  }

  /** Transparent, selectable spans over an image page from OCR lines. */
  function paintOcrLayer(s: PageSlot, lines: OcrLine[]): void {
    s.el.querySelector(".ocrLayer")?.remove();
    const layer = document.createElement("div");
    layer.className = "ocrLayer";
    for (const l of sortedLines(lines)) {
      const span = document.createElement("span");
      span.textContent = l.t;
      span.style.left = `${l.x * 100}%`;
      span.style.top = `${l.y * 100}%`;
      span.style.setProperty("--h", String(l.h));
      span.dataset.w = String(l.w);
      layer.append(span);
      layer.append(document.createElement("br"));
    }
    s.el.append(layer);
    // Stretch each line to its box width (ratio holds at every zoom).
    const pw = s.el.offsetWidth;
    for (const span of layer.querySelectorAll<HTMLElement>("span")) {
      const want = Number(span.dataset.w) * pw;
      const have = span.offsetWidth;
      if (have > 0 && want > 0) span.style.setProperty("--sx", String(want / have));
    }
    applyHighlight(s);
  }

  async function renderSlot(s: PageSlot): Promise<void> {
    if (!doc || destroyed) return;
    const scale = scaleOf();
    if (s.rendered === scale || s.task) return;
    const page = s.page ?? (await doc.getPage(s.index));
    if (destroyed) return;
    s.page = page;
    const viewport = page.getViewport({ scale });
    const dpr = window.devicePixelRatio || 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    // Fill the page box so a stale canvas stretches while zoom re-renders.
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    const task = page.render({
      canvas,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
    });
    s.task = task;
    try {
      await task.promise;
    } catch {
      // Cancelled (zoom / scrolled away) — a later pass re-renders.
      if (s.task === task) s.task = undefined;
      return;
    }
    if (s.task !== task || destroyed) return;
    s.task = undefined;
    s.el.querySelector("canvas")?.remove();
    s.el.prepend(canvas);
    s.rendered = scale;

    s.textLayer?.cancel();
    s.el.querySelector(".textLayer")?.remove();
    const textDiv = document.createElement("div");
    textDiv.className = "textLayer";
    s.el.append(textDiv);
    const tl = new TextLayer({
      textContentSource: page.streamTextContent(),
      container: textDiv,
      viewport,
    });
    s.textLayer = tl;
    try {
      await tl.render();
    } catch {
      /* cancelled */
    }
    const image = !textDiv.querySelector("span:not(.markedContent)");
    s.el.classList.toggle("is-image-page", image);
    if (!image) {
      applyHighlight(s);
      return;
    }
    // No native text (scanned / printed as pictures): OCR it if we can.
    const known = ocrLines.get(s.index);
    if (Array.isArray(known)) {
      paintOcrLayer(s, known);
    } else if (opts.ocr && !s.el.querySelector(".ocrLayer")) {
      void getOcr(s.index).then((lines) => {
        if (lines && s.rendered && !destroyed) paintOcrLayer(s, lines);
      });
    }
  }

  function updateVisible(): void {
    scheduled = 0;
    if (!doc || destroyed || isHidden()) return;
    // A DOM reparent resets scrollTop to 0 without any user scroll; put the
    // reading position back instead of adopting page 1.
    if (scroller.scrollTop === 0 && lastTop > 0 && reading.page > 1 && !userScrolled) {
      lastTop = 0;
      restoreReading();
    }
    userScrolled = false;
    const top = scroller.scrollTop;
    lastTop = top;
    const bottom = top + scroller.clientHeight;
    const mid = top + scroller.clientHeight / 3;
    let best = currentPage;
    for (const s of slots) {
      const y0 = s.el.offsetTop;
      const y1 = y0 + s.el.offsetHeight;
      if (y0 <= mid && y1 >= mid) best = s.index;
      if (y1 >= top - RENDER_MARGIN_PX && y0 <= bottom + RENDER_MARGIN_PX) {
        void renderSlot(s);
      } else if (
        s.rendered &&
        (y1 < top - RELEASE_MARGIN_PX || y0 > bottom + RELEASE_MARGIN_PX)
      ) {
        releaseSlot(s);
      }
    }
    // At the very bottom the last page may never cross the 1/3 line.
    if (top + scroller.clientHeight >= scroller.scrollHeight - 2 && slots.length) {
      best = slots[slots.length - 1]!.index;
    }
    if (best !== currentPage) {
      currentPage = best;
      opts.onPage?.(currentPage, slots.length);
    }
    const anchor = slots[currentPage - 1];
    if (anchor?.el.offsetHeight) {
      reading = { page: currentPage, frac: (top - anchor.el.offsetTop) / anchor.el.offsetHeight };
    }
  }

  /** Scroll back to `reading` after a re-layout or after being hidden. */
  function restoreReading(): void {
    const anchor = slots[reading.page - 1];
    if (!anchor) return;
    currentPage = reading.page;
    scroller.scrollTop = anchor.el.offsetTop + reading.frac * anchor.el.offsetHeight;
  }

  function schedule(): void {
    if (scheduled) return;
    scheduled = requestAnimationFrame(updateVisible);
  }

  function scrollToPage(page: number): void {
    const s = slots[page - 1];
    if (!s) return;
    reading = { page, frac: s.el.offsetHeight ? -PAGE_GAP / s.el.offsetHeight : 0 };
    scroller.scrollTop = s.el.offsetTop - PAGE_GAP;
  }

  /** Re-lay out at the current zoom, keeping the reading position. */
  function relayout(): void {
    for (const s of slots) {
      if (s.rendered) {
        s.task?.cancel();
        s.task = undefined;
        s.rendered = 0; // keep the stale canvas visible until the new one lands
      }
    }
    layoutSlots();
    if (!isHidden()) restoreReading();
    // Pinch fires many zoom steps; render once it settles.
    window.clearTimeout(relayoutTimer);
    relayoutTimer = window.setTimeout(schedule, 140);
  }

  function clamp(z: number): number {
    return Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, z));
  }

  // ── Notes ────────────────────────────────────────────────────────
  let noteIdsSeen: Set<string> | null = null;
  function paintNotes(): void {
    // The first paint is the card opening with saved marks; later new marks ink in.
    const fresh = new Set<string>();
    if (noteIdsSeen) for (const n of notes) if (!noteIdsSeen.has(n.id)) fresh.add(n.id);
    noteIdsSeen = new Set(notes.map((n) => n.id));
    let inkRank = 0;
    const byPage = new Map<number, PdfNote[]>();
    for (const n of notes) {
      const list = byPage.get(n.page) ?? [];
      list.push(n);
      byPage.set(n.page, list);
    }
    let num = 0;
    const numbers = new Map<string, number>();
    for (const n of [...notes]
      .filter((x) => x.source !== "user")
      .sort((a, b) => a.page - b.page || (a.box?.y ?? 0) - (b.box?.y ?? 0))) {
      numbers.set(n.id, ++num);
    }
    for (const s of slots) {
      s.notesEl.replaceChildren();
      const list = byPage.get(s.index) ?? [];
      let pinRow = 0;
      for (const n of list) {
        const el = document.createElement("div");
        el.dataset.noteId = n.id;
        el.title = n.note;
        if (n.source === "user" && n.box) {
          el.className = "pdf-note-memo is-user";
          el.style.left = `${n.box.x * 100}%`;
          el.style.top = `${n.box.y * 100}%`;
          el.textContent = n.note || "…";
        } else if (n.box) {
          el.className = `pdf-note-box is-${n.source ?? "claude"}`;
          Object.assign(el.style, {
            left: `${n.box.x * 100}%`,
            top: `${n.box.y * 100}%`,
            width: `${n.box.w * 100}%`,
            height: `${n.box.h * 100}%`,
          });
        } else {
          el.className = `pdf-note-pin is-${n.source ?? "claude"}`;
          el.style.top = `${8 + pinRow++ * 28}px`;
        }
        if (fresh.has(n.id)) {
          el.classList.add("is-new");
          el.style.animationDelay = `${Math.min(inkRank++ * 0.12, 1.5)}s`;
        }
        if (n.source !== "user") {
          const badge = document.createElement("span");
          badge.className = "pdf-note-num";
          badge.textContent = String(numbers.get(n.id) ?? "");
          el.append(badge);
        }
        el.addEventListener("mouseenter", () => {
          el.classList.add("is-lit");
          opts.onNoteHover?.(n.id);
        });
        el.addEventListener("mouseleave", () => {
          el.classList.remove("is-lit");
          opts.onNoteHover?.(null);
        });
        el.addEventListener("mousedown", (e) => {
          e.stopPropagation();
          e.preventDefault();
        });
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          opts.onNoteClick?.(n.id, el.getBoundingClientRect());
        });
        s.notesEl.append(el);
      }
    }
  }

  // ── Ink (pen / highlighter / eraser / memo) ──────────────────────
  const SVG_NS = "http://www.w3.org/2000/svg";
  const strokeEl = (st: PdfInk): SVGPolylineElement => {
    const pl = document.createElementNS(SVG_NS, "polyline");
    pl.setAttribute("points", st.pts.map(([x, y]) => `${x},${y}`).join(" "));
    pl.setAttribute("class", `pdf-ink-stroke is-${st.tool}`);
    pl.dataset.inkId = st.id;
    return pl;
  };
  function paintInk(): void {
    for (const s of slots) {
      s.inkEl.replaceChildren(...ink.filter((st) => st.page === s.index).map(strokeEl));
    }
  }
  const nextInkId = (): string =>
    `i${ink.reduce((m, st) => Math.max(m, Number(st.id.replace(/\D/g, "")) || 0), 0) + 1}`;
  /** Pointer drawing on a page's ink layer (only while a tool is on). */
  function wireInk(s: PageSlot): void {
    s.inkEl.addEventListener("pointerdown", (e) => {
      if (!tool || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const pt = (ev: MouseEvent): [number, number] => {
        const p = pagePoint(s.el, ev);
        return [
          Math.round((p.x / (s.el.offsetWidth || 1)) * 10000) / 10000,
          Math.round((p.y / (s.el.offsetHeight || 1)) * 10000) / 10000,
        ];
      };
      const first = pt(e);
      if (tool === "memo") {
        opts.onMemo?.(s.index, first[0], first[1]);
        return;
      }
      s.inkEl.setPointerCapture(e.pointerId);
      if (tool === "eraser") {
        const erase = (ev: MouseEvent): void => {
          const [cx, cy] = pt(ev);
          const w = s.el.offsetWidth || 1;
          const h = s.el.offsetHeight || 1;
          const reach = 9; // px
          const hit = (st: PdfInk): boolean =>
            st.page === s.index &&
            st.pts.some(([x, y]) => Math.hypot((x - cx) * w, (y - cy) * h) <= reach);
          if (ink.some(hit)) {
            ink = ink.filter((st) => !hit(st));
            paintInk();
            opts.onInk?.(ink);
          }
        };
        erase(e);
        const move = (ev: PointerEvent): void => erase(ev);
        const up = (): void => {
          s.inkEl.removeEventListener("pointermove", move);
          s.inkEl.removeEventListener("pointerup", up);
          s.inkEl.removeEventListener("pointercancel", up);
        };
        s.inkEl.addEventListener("pointermove", move);
        s.inkEl.addEventListener("pointerup", up);
        s.inkEl.addEventListener("pointercancel", up);
        return;
      }
      const stroke: PdfInk = { id: nextInkId(), page: s.index, tool, pts: [first] };
      const live = strokeEl(stroke);
      live.classList.add("is-live");
      s.inkEl.append(live);
      const move = (ev: PointerEvent): void => {
        const q = pt(ev);
        const last = stroke.pts[stroke.pts.length - 1]!;
        if (Math.hypot((q[0] - last[0]) * s.el.offsetWidth, (q[1] - last[1]) * s.el.offsetHeight) < 1.5) return;
        stroke.pts.push(q);
        live.setAttribute("points", stroke.pts.map(([x, y]) => `${x},${y}`).join(" "));
      };
      const up = (): void => {
        s.inkEl.removeEventListener("pointermove", move);
        s.inkEl.removeEventListener("pointerup", up);
        s.inkEl.removeEventListener("pointercancel", up);
        live.classList.remove("is-live");
        if (stroke.pts.length === 1) stroke.pts.push([first[0] + 0.0005, first[1]]);
        ink = [...ink, stroke];
        opts.onInk?.(ink);
      };
      s.inkEl.addEventListener("pointermove", move);
      s.inkEl.addEventListener("pointerup", up);
      s.inkEl.addEventListener("pointercancel", up);
    });
  }

  // ── Search highlight ─────────────────────────────────────────────
  function applyHighlight(s: PageSlot): void {
    const q = highlight.toLowerCase();
    for (const span of s.el.querySelectorAll<HTMLElement>(".textLayer span, .ocrLayer span")) {
      const hit = !!q && (span.textContent ?? "").toLowerCase().includes(q);
      span.classList.toggle("is-hit", hit);
      if (!hit) span.classList.remove("is-hit-current");
    }
  }

  // ── Selection → "send to Claude" chip ───────────────────────────
  const onSelectionEnd = (): void => {
    const sel = window.getSelection();
    const text = sel?.toString().replace(/\s+/g, " ").trim() ?? "";
    if (!sel || !text || sel.rangeCount === 0) {
      opts.onSelection?.(null, null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!pagesEl.contains(range.commonAncestorContainer)) {
      opts.onSelection?.(null, null);
      return;
    }
    const startEl =
      range.startContainer instanceof Element
        ? range.startContainer
        : range.startContainer.parentElement;
    const slotEl = startEl?.closest(".pdf-page") as HTMLElement | null;
    const page = Number(slotEl?.dataset.page) || currentPage;
    const rr = range.getBoundingClientRect();
    let box: PdfBox | undefined;
    if (slotEl) {
      const sr = slotEl.getBoundingClientRect();
      if (sr.width && sr.height) {
        const x = Math.min(1, Math.max(0, (rr.left - sr.left) / sr.width));
        const y = Math.min(1, Math.max(0, (rr.top - sr.top) / sr.height));
        const x2 = Math.min(1, Math.max(0, (rr.right - sr.left) / sr.width));
        const y2 = Math.min(1, Math.max(0, (rr.bottom - sr.top) / sr.height));
        box = { x, y, w: Math.max(0.01, x2 - x), h: Math.max(0.008, y2 - y) };
      }
    }
    opts.onSelection?.({ text, page, box }, rr);
  };
  pagesEl.addEventListener("mouseup", () => {
    if (boxDrag) return;
    setTimeout(onSelectionEnd, 0);
  });

  // Box selection: image pages (outside OCR text), or Alt+drag on any page.
  let boxDrag: { slotEl: HTMLElement; x0: number; y0: number; box: HTMLElement } | null = null;
  const pagePoint = (slotEl: HTMLElement, e: MouseEvent): { x: number; y: number } => {
    const r = slotEl.getBoundingClientRect();
    const sx = slotEl.offsetWidth / (r.width || 1); // undo board zoom
    return {
      x: Math.min(slotEl.offsetWidth, Math.max(0, (e.clientX - r.left) * sx)),
      y: Math.min(slotEl.offsetHeight, Math.max(0, (e.clientY - r.top) * sx)),
    };
  };
  const clearBox = (): void => {
    pagesEl.querySelectorAll(".pdf-box").forEach((b) => b.remove());
  };
  pagesEl.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || tool) return;
    const target = e.target as HTMLElement;
    const slotEl = target.closest(".pdf-page") as HTMLElement | null;
    clearBox();
    if (!slotEl) return;
    const onOcrText = !!target.closest(".ocrLayer span");
    const boxMode = e.altKey || (slotEl.classList.contains("is-image-page") && !onOcrText);
    if (!boxMode) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    const p = pagePoint(slotEl, e);
    const box = document.createElement("div");
    box.className = "pdf-box";
    slotEl.append(box);
    boxDrag = { slotEl, x0: p.x, y0: p.y, box };
    const onMove = (ev: MouseEvent): void => {
      if (!boxDrag) return;
      const q = pagePoint(boxDrag.slotEl, ev);
      const x = Math.min(boxDrag.x0, q.x);
      const y = Math.min(boxDrag.y0, q.y);
      Object.assign(boxDrag.box.style, {
        left: `${x}px`,
        top: `${y}px`,
        width: `${Math.abs(q.x - boxDrag.x0)}px`,
        height: `${Math.abs(q.y - boxDrag.y0)}px`,
      });
    };
    const onUp = (ev: MouseEvent): void => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      const drag = boxDrag;
      boxDrag = null;
      if (!drag) return;
      const q = pagePoint(drag.slotEl, ev);
      const x = Math.min(drag.x0, q.x);
      const y = Math.min(drag.y0, q.y);
      const w = Math.abs(q.x - drag.x0);
      const h = Math.abs(q.y - drag.y0);
      const canvas = drag.slotEl.querySelector("canvas");
      if (w < 8 || h < 8 || !canvas) {
        drag.box.remove();
        opts.onSelection?.(null, null);
        return;
      }
      const page = Number(drag.slotEl.dataset.page) || currentPage;
      const rect = drag.box.getBoundingClientRect();
      // Show the chip right away from the on-screen pixels, then swap in a
      // sharper crop rendered at a resolution Claude can read small text in.
      const k = canvas.width / drag.slotEl.offsetWidth;
      const quick = document.createElement("canvas");
      quick.width = Math.round(w * k);
      quick.height = Math.round(h * k);
      quick.getContext("2d")?.drawImage(canvas, x * k, y * k, w * k, h * k, 0, 0, quick.width, quick.height);
      const fx = x / drag.slotEl.offsetWidth;
      const fy = y / drag.slotEl.offsetHeight;
      const fw = w / drag.slotEl.offsetWidth;
      const fh = h / drag.slotEl.offsetHeight;
      const areaBox = { x: fx, y: fy, w: fw, h: fh };
      opts.onSelection?.({ text: "", page, image: quick.toDataURL("image/png"), box: areaBox }, rect);
      void cropSharp(page, fx, fy, fw, fh).then((img) => {
        if (img && drag.box.isConnected) {
          opts.onSelection?.({ text: "", page, image: img, box: areaBox }, drag.box.getBoundingClientRect());
        }
      });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });
  /** Crop (fractions of the page) rendered so the area is ~1600px wide. */
  async function cropSharp(
    page: number,
    fx: number,
    fy: number,
    fw: number,
    fh: number
  ): Promise<string | null> {
    if (!doc || destroyed) return null;
    try {
      const p = await doc.getPage(page);
      const base = p.getViewport({ scale: 1 });
      // Cap the full-page canvas at ~8k px on its long side.
      const scale = Math.min(
        1600 / Math.max(1, fw * base.width),
        8000 / Math.max(base.width, base.height)
      );
      const viewport = p.getViewport({ scale });
      const full = document.createElement("canvas");
      full.width = Math.floor(viewport.width);
      full.height = Math.floor(viewport.height);
      await p.render({ canvas: full, viewport }).promise;
      const out = document.createElement("canvas");
      out.width = Math.max(1, Math.round(fw * full.width));
      out.height = Math.max(1, Math.round(fh * full.height));
      out
        .getContext("2d")
        ?.drawImage(full, fx * full.width, fy * full.height, out.width, out.height, 0, 0, out.width, out.height);
      return out.toDataURL("image/png");
    } catch {
      return null;
    }
  }

  const onSelChange = (): void => {
    if (boxDrag || pagesEl.querySelector(".pdf-box")) return; // box selection owns it
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) opts.onSelection?.(null, null);
  };
  document.addEventListener("selectionchange", onSelChange);

  scroller.addEventListener("scroll", schedule, { passive: true });
  for (const type of ["wheel", "keydown", "pointerdown", "touchmove"]) {
    scroller.addEventListener(type, () => (userScrolled = true), { passive: true, capture: true });
  }
  const ro = new ResizeObserver(() => {
    if (!doc) return;
    if (isHidden()) {
      wasHidden = true; // ignore the 0×0 size; nothing to lay out
      return;
    }
    if (wasHidden) {
      wasHidden = false;
      if (fitWidth) zoom = computeFitZoom();
      layoutSlots();
      restoreReading();
      schedule();
      return;
    }
    if (fitWidth) {
      const next = computeFitZoom();
      if (Math.abs(next - zoom) > 0.01) {
        zoom = next;
        relayout();
        return;
      }
    }
    schedule();
  });
  ro.observe(scroller);

  const loadingTask = openPdfDocument(opts.data);
  loadingTask.promise.then(
    async (loaded) => {
      if (destroyed) {
        void loaded.destroy();
        return;
      }
      doc = loaded;
      // Page sizes up front so the scroll height is right before rendering.
      const sizes: Array<{ w: number; h: number }> = [];
      for (let i = 1; i <= loaded.numPages; i++) {
        const p = await loaded.getPage(i);
        if (destroyed) return;
        const vp = p.getViewport({ scale: 1 });
        sizes.push({ w: vp.width, h: vp.height });
      }
      slots = sizes.map((sz, i) => {
        const el = document.createElement("div");
        el.className = "pdf-page";
        el.dataset.page = String(i + 1);
        const inkEl = document.createElementNS(SVG_NS, "svg");
        inkEl.setAttribute("class", "pdf-ink");
        inkEl.setAttribute("viewBox", "0 0 1 1");
        inkEl.setAttribute("preserveAspectRatio", "none");
        el.append(inkEl);
        const notesEl = document.createElement("div");
        notesEl.className = "pdf-notes";
        el.append(notesEl);
        pagesEl.append(el);
        const slot: PageSlot = { index: i + 1, el, notesEl, inkEl, w: sz.w, h: sz.h, rendered: 0 };
        wireInk(slot);
        return slot;
      });
      paintInk();
      if (fitWidth) zoom = computeFitZoom();
      layoutSlots();
      paintNotes();
      currentPage = Math.min(Math.max(1, currentPage), slots.length);
      scrollToPage(currentPage);
      opts.onReady?.(slots.length);
      opts.onPage?.(currentPage, slots.length);
      schedule();
    },
    (err: unknown) => {
      if (destroyed) return;
      const name = (err as { name?: string })?.name;
      opts.onError?.(
        name === "PasswordException"
          ? "password"
          : err instanceof Error
            ? err.message
            : String(err)
      );
    }
  );


  function clearLocateEls(): void {
    pagesEl.querySelectorAll(".pdf-locate").forEach((el) => el.remove());
  }

  /** Boxes (page fractions) of the text-layer lines that hold `quote`. */
  function findQuoteBoxes(s: PageSlot, quote: string): PdfBox[] {
    const norm = (v: string): string => v.replace(/\s+/g, " ").trim().toLowerCase();
    const spans = [...s.el.querySelectorAll<HTMLElement>(".textLayer span, .ocrLayer span")].filter(
      (el) => !el.classList.contains("markedContent") && (el.textContent || "").trim()
    );
    let all = "";
    const ranges: { el: HTMLElement; from: number; to: number }[] = [];
    for (const el of spans) {
      const txt = norm(el.textContent || "");
      if (!txt) continue;
      ranges.push({ el, from: all.length, to: all.length + txt.length });
      all += `${txt} `;
    }
    const q = norm(quote);
    if (!q) return [];
    // Whole quote, then shrinking prefixes (a long quote may break across columns).
    let at = -1;
    for (const n of [q.length, 60, 40, 24, 14]) {
      if (n > q.length) continue;
      at = all.indexOf(q.slice(0, n));
      if (at >= 0) break;
    }
    if (at < 0) return [];
    const end = at + q.length;
    const pr = s.el.getBoundingClientRect();
    if (!pr.width || !pr.height) return [];
    const rects: DOMRect[] = ranges
      .filter((r) => r.to > at && r.from < end)
      .map((r) => r.el.getBoundingClientRect());
    // One box per text line.
    rects.sort((a, b) => a.top - b.top || a.left - b.left);
    const lines: { l: number; t: number; r: number; b: number }[] = [];
    for (const r of rects) {
      const last = lines[lines.length - 1];
      const overlap = last ? Math.min(last.b, r.bottom) - Math.max(last.t, r.top) : -1;
      if (last && overlap > Math.min(last.b - last.t, r.height) * 0.5) {
        last.l = Math.min(last.l, r.left);
        last.r = Math.max(last.r, r.right);
        last.t = Math.min(last.t, r.top);
        last.b = Math.max(last.b, r.bottom);
      } else {
        lines.push({ l: r.left, t: r.top, r: r.right, b: r.bottom });
      }
    }
    const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
    return lines.map((ln) => ({
      x: clamp01((ln.l - pr.left) / pr.width),
      y: clamp01((ln.t - pr.top) / pr.height),
      w: clamp01((ln.r - ln.l) / pr.width),
      h: clamp01((ln.b - ln.t) / pr.height),
    }));
  }

  function paintLocate(s: PageSlot, boxes: PdfBox[], label: string): PdfBox {
    clearLocateEls();
    const x0 = Math.min(...boxes.map((b) => b.x));
    const y0 = Math.min(...boxes.map((b) => b.y));
    const x1 = Math.max(...boxes.map((b) => b.x + b.w));
    const y1 = Math.max(...boxes.map((b) => b.y + b.h));
    const union = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    const root = document.createElement("div");
    root.className = "pdf-locate";
    const pct = (v: number): string => `${(v * 100).toFixed(3)}%`;
    boxes.forEach((b, i) => {
      const line = document.createElement("div");
      line.className = "pdf-locate-line";
      line.style.cssText = `left:${pct(b.x - 0.006)};top:${pct(b.y - 0.003)};width:${pct(b.w + 0.012)};height:${pct(b.h + 0.006)};--d:${i * 140}ms`;
      root.append(line);
    });
    const ring = document.createElement("div");
    ring.className = "pdf-locate-ring";
    ring.style.cssText = `left:${pct(union.x - 0.012)};top:${pct(union.y - 0.008)};width:${pct(union.w + 0.024)};height:${pct(union.h + 0.016)};--d:${boxes.length * 140 + 500}ms`;
    root.append(ring);
    const tag = document.createElement("button");
    tag.type = "button";
    tag.className = "pdf-locate-tag" + (union.y < 0.08 ? " is-below" : "");
    tag.style.cssText = `left:${pct(union.x)};top:${pct(union.y < 0.08 ? union.y + union.h : union.y)};--d:${boxes.length * 140 + 200}ms`;
    tag.innerHTML = '<span class="pdf-locate-pin"></span><span class="pdf-locate-txt"></span>';
    (tag.querySelector(".pdf-locate-pin") as HTMLElement).textContent = `p.${s.index}`;
    (tag.querySelector(".pdf-locate-txt") as HTMLElement).textContent = label;
    tag.addEventListener("click", () => root.remove());
    root.append(tag);
    s.el.append(root);
    return union;
  }

  async function textOf(page: number): Promise<string> {
    const native = await getNativeText(page);
    if (native) return native;
    const lines = await getOcr(page);
    return lines ? sortedLines(lines).map((l) => l.t).join("\n") : "";
  }

  return {
    setZoom(next) {
      fitWidth = false;
      const z = clamp(next);
      if (Math.abs(z - zoom) < 0.001) return;
      zoom = z;
      relayout();
      opts.onZoom?.(zoom);
    },
    getZoom: () => zoom,
    isFitWidth: () => fitWidth,
    async hasQuote(page, quote) {
      const norm = (v: string): string => v.replace(/\s+/g, " ").trim().toLowerCase();
      const q = norm(quote);
      if (!q || page < 1 || page > slots.length) return false;
      const all = norm(await this.pageText(page, 1_000_000));
      // Same rule as the marker: whole quote, then shrinking prefixes.
      return [q.length, 60, 40, 24, 14].some((n) => n <= q.length && all.includes(q.slice(0, n)));
    },
    fitIfCropped() {
      if (!doc || isHidden()) return;
      const fit = computeFitZoom();
      if (!fitWidth && zoom > fit + 0.01) {
        fitWidth = true;
        zoom = fit;
        relayout();
        opts.onZoom?.(undefined);
      }
    },
    setFitWidth() {
      fitWidth = true;
      if (doc) {
        zoom = computeFitZoom();
        relayout();
      }
      opts.onZoom?.(undefined);
    },
    goToPage(page) {
      if (!slots.length) return;
      currentPage = Math.min(Math.max(1, page), slots.length);
      scrollToPage(currentPage);
      opts.onPage?.(currentPage, slots.length);
    },
    getPage: () => currentPage,
    getTotal: () => slots.length,
    async pageImage(page, maxWidth = 1400) {
      if (!doc || page < 1 || page > doc.numPages) return "";
      return renderPng(page, maxWidth, "image/jpeg", 0.85, true);
    },
    async thumbnail(page, width) {
      if (!doc || page < 1 || page > doc.numPages || destroyed) return null;
      const p = await doc.getPage(page);
      const base = p.getViewport({ scale: 1 });
      const dpr = window.devicePixelRatio || 1;
      const viewport = p.getViewport({ scale: (width * dpr) / base.width });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${Math.round(viewport.height / dpr)}px`;
      await p.render({ canvas, viewport }).promise;
      return canvas;
    },
    clearBox: () => clearBox(),
    async isImagePage(page) {
      if (!doc || page < 1 || page > doc.numPages) return false;
      return !(await getNativeText(page));
    },
    async pageText(page, maxChars = 4000) {
      if (!doc || page < 1 || page > doc.numPages) return "";
      const out = await textOf(page);
      return out.length > maxChars ? `${out.slice(0, maxChars)}…` : out;
    },
    setNotes(next) {
      notes = next;
      paintNotes();
    },
    setInk(next) {
      ink = next;
      paintInk();
    },
    setTool(next) {
      tool = next;
      pagesEl.classList.toggle("has-tool", !!next);
      pagesEl.dataset.tool = next ?? "";
      if (next) {
        window.getSelection()?.removeAllRanges();
        clearBox();
      }
    },
    litNote(id) {
      pagesEl.querySelectorAll(".is-lit").forEach((el) => el.classList.remove("is-lit"));
      if (id) pagesEl.querySelector(`[data-note-id="${CSS.escape(id)}"]`)?.classList.add("is-lit");
    },
    clearLocate: () => clearLocateEls(),
    async locate(page, o) {
      const s = slots[page - 1];
      if (!s || destroyed) return { found: false };
      currentPage = page;
      scrollToPage(page);
      opts.onPage?.(page, slots.length);
      // Wait for the page (and its text layer) to render.
      void renderSlot(s);
      for (let i = 0; i < 40 && !destroyed; i++) {
        if (s.rendered && s.el.querySelector(".textLayer span, .ocrLayer span")) break;
        if (s.rendered && s.el.classList.contains("is-image-page") && !opts.ocr) break;
        await new Promise((r) => setTimeout(r, 100));
        if (i === 10) void renderSlot(s);
      }
      let boxes = o.quote ? findQuoteBoxes(s, o.quote) : [];
      const matched = boxes.length > 0;
      if (!matched && o.box) boxes = [o.box];
      if (!boxes.length) return { found: false };
      const union = paintLocate(s, boxes, o.label ?? "");
      scroller.scrollTo({
        top: Math.max(0, s.el.offsetTop + union.y * s.el.offsetHeight - scroller.clientHeight / 3),
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
      return { found: matched || !!o.box, box: union };
    },
    focusNote(id) {
      const n = notes.find((x) => x.id === id);
      if (!n) return;
      const s = slots[n.page - 1];
      if (!s) return;
      currentPage = n.page;
      const y = n.box ? n.box.y * s.el.offsetHeight : 0;
      scroller.scrollTop = Math.max(0, s.el.offsetTop + y - scroller.clientHeight / 4);
      opts.onPage?.(currentPage, slots.length);
      const el = s.notesEl.querySelector(`[data-note-id="${CSS.escape(id)}"]`);
      el?.classList.remove("is-flash");
      void (el as HTMLElement | null)?.offsetWidth;
      el?.classList.add("is-flash");
    },
    async search(query, onProgress) {
      const q = query.trim().toLowerCase();
      if (!q || !doc) return [];
      const hits: PdfSearchHit[] = [];
      for (let p = 1; p <= doc.numPages && !destroyed; p++) {
        const text = await textOf(p);
        const low = text.toLowerCase();
        let at = low.indexOf(q);
        while (at >= 0) {
          const from = Math.max(0, at - 24);
          hits.push({
            page: p,
            snippet: text.slice(from, at + q.length + 24).replace(/\s+/g, " "),
          });
          at = low.indexOf(q, at + q.length);
        }
        onProgress?.(p, doc.numPages);
      }
      return hits;
    },
    setHighlight(query) {
      highlight = query.trim();
      for (const s of slots) if (s.rendered) applyHighlight(s);
    },
    revealHit(page, nth) {
      const s = slots[page - 1];
      if (!s) return;
      const find = (): HTMLElement | null =>
        s.el.querySelectorAll<HTMLElement>(".is-hit")[nth] ??
        s.el.querySelector<HTMLElement>(".is-hit");
      pagesEl.querySelectorAll(".is-hit-current").forEach((el) => el.classList.remove("is-hit-current"));
      const go = (): void => {
        const span = find();
        if (span) {
          span.classList.add("is-hit-current");
          const r = span.getBoundingClientRect();
          const pr = s.el.getBoundingClientRect();
          const k = s.el.offsetHeight / (pr.height || 1);
          scroller.scrollTop = Math.max(
            0,
            s.el.offsetTop + (r.top - pr.top) * k - scroller.clientHeight / 3
          );
        } else {
          scrollToPage(page);
        }
      };
      scrollToPage(page);
      currentPage = page;
      opts.onPage?.(page, slots.length);
      // The page may need to render (and OCR) before its spans exist.
      void renderSlot(s).then(() => setTimeout(go, 60));
    },
    getDocument: () => doc,
    destroy() {
      destroyed = true;
      if (scheduled) cancelAnimationFrame(scheduled);
      window.clearTimeout(relayoutTimer);
      ro.disconnect();
      document.removeEventListener("selectionchange", onSelChange);
      for (const s of slots) releaseSlot(s);
      slots = [];
      void loadingTask.destroy();
      pagesEl.remove();
    },
  };
}

