/**
 * PDF viewer for board PDF cards (pdf.js).
 *
 * Continuous vertical pages. Only pages near the viewport get a canvas and a
 * text layer (for selection); pages far away are released. Bytes come from
 * the main process over IPC, so no file:// fetch / CSP changes are needed.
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
export const PDF_ZOOM_MIN = 0.25;
export const PDF_ZOOM_MAX = 4;
/** Pages rendered beyond the visible ones (each side). */
const RENDER_MARGIN_PX = 1200;
/** Pages further than this from the viewport drop their canvas. */
const RELEASE_MARGIN_PX = 4000;
const PAGE_GAP = 10;

export type PdfSelection = { text: string; page: number };

export type PdfViewer = {
  setZoom: (zoom: number) => void;
  getZoom: () => number;
  /** "fit" = page width fills the card. */
  isFitWidth: () => boolean;
  setFitWidth: () => void;
  goToPage: (page: number) => void;
  getPage: () => number;
  getTotal: () => number;
  /** Visible page text (for Claude), trimmed. */
  pageText: (page: number, maxChars?: number) => Promise<string>;
  destroy: () => void;
};

type PageSlot = {
  index: number; // 1-based
  el: HTMLElement;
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
    onPage?: (page: number, total: number) => void;
    onZoom?: (zoom: number | undefined) => void;
    onSelection?: (sel: PdfSelection | null, rect: DOMRect | null) => void;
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

  const scaleOf = (): number => zoom * PX_PER_PT;

  function computeFitZoom(): number {
    const widest = slots.reduce((m, s) => Math.max(m, s.w), 0) || 612;
    const avail = Math.max(120, scroller.clientWidth - 24);
    return clamp(avail / (widest * PX_PER_PT));
  }

  function layoutSlots(): void {
    const scale = scaleOf();
    for (const s of slots) {
      s.el.style.width = `${Math.floor(s.w * scale)}px`;
      s.el.style.height = `${Math.floor(s.h * scale)}px`;
      s.el.style.setProperty("--total-scale-factor", String(scale));
    }
  }

  function releaseSlot(s: PageSlot): void {
    s.task?.cancel();
    s.task = undefined;
    s.textLayer?.cancel();
    s.textLayer = undefined;
    s.el.querySelector("canvas")?.remove();
    s.el.querySelector(".textLayer")?.remove();
    s.rendered = 0;
    s.page?.cleanup();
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
  }

  function updateVisible(): void {
    scheduled = 0;
    if (!doc || destroyed) return;
    const top = scroller.scrollTop;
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
  }

  function schedule(): void {
    if (scheduled) return;
    scheduled = requestAnimationFrame(updateVisible);
  }

  function scrollToPage(page: number): void {
    const s = slots[page - 1];
    if (s) scroller.scrollTop = s.el.offsetTop - PAGE_GAP;
  }

  /** Re-lay out at the current zoom, keeping the reading position. */
  function relayout(): void {
    const anchor = slots[currentPage - 1];
    const frac =
      anchor && anchor.el.offsetHeight
        ? (scroller.scrollTop - anchor.el.offsetTop) / anchor.el.offsetHeight
        : 0;
    for (const s of slots) {
      if (s.rendered) {
        s.task?.cancel();
        s.task = undefined;
        s.rendered = 0; // keep the stale canvas visible until the new one lands
      }
    }
    layoutSlots();
    if (anchor) {
      scroller.scrollTop = anchor.el.offsetTop + frac * anchor.el.offsetHeight;
    }
    // Pinch fires many zoom steps; render once it settles.
    window.clearTimeout(relayoutTimer);
    relayoutTimer = window.setTimeout(schedule, 140);
  }

  function clamp(z: number): number {
    return Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, z));
  }

  // Selection → "send to Claude" chip.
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
    opts.onSelection?.({ text, page }, range.getBoundingClientRect());
  };
  pagesEl.addEventListener("mouseup", () => setTimeout(onSelectionEnd, 0));
  const onSelChange = (): void => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) opts.onSelection?.(null, null);
  };
  document.addEventListener("selectionchange", onSelChange);

  scroller.addEventListener("scroll", schedule, { passive: true });
  const ro = new ResizeObserver(() => {
    if (!doc) return;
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

  const loadingTask = getDocument({
    data: opts.data,
  });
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
        pagesEl.append(el);
        return { index: i + 1, el, w: sz.w, h: sz.h, rendered: 0 };
      });
      if (fitWidth) zoom = computeFitZoom();
      layoutSlots();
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
    async pageText(page, maxChars = 4000) {
      if (!doc || page < 1 || page > doc.numPages) return "";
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
      return out.length > maxChars ? `${out.slice(0, maxChars)}…` : out;
    },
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
