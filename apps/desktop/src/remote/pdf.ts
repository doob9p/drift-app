/** PDF pages as canvases, drawn when they scroll near. The legacy build runs on older Safari. */
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { el } from "./dom";

GlobalWorkerOptions.workerSrc = workerUrl;

/** `url` is read in ranges: only what the pages on screen need is downloaded. */
export async function pdfPages(url: string): Promise<{ node: HTMLElement; dispose: () => void }> {
  const task = getDocument({
    url,
    withCredentials: true,
    disableAutoFetch: true,
    disableStream: true,
    rangeChunkSize: 1024 * 1024,
    cMapUrl: new URL("/pdfjs/cmaps/", location.href).href,
    cMapPacked: true,
    standardFontDataUrl: new URL("/pdfjs/standard_fonts/", location.href).href,
  });
  const pdf = await task.promise;
  const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
  const node = el("div", { className: "scroll pdf" });

  async function draw(box: HTMLElement, n: number): Promise<void> {
    const page = await pdf.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const scale = (box.clientWidth / base.width) * Math.min(window.devicePixelRatio || 1, 2);
    const viewport = page.getViewport({ scale });
    const canvas = el("canvas", { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) });
    box.style.aspectRatio = `${base.width} / ${base.height}`;
    box.replaceChildren(canvas);
    await page.render({ canvas, viewport }).promise;
  }

  // Pages far from the screen are emptied again: a phone has little canvas memory.
  const seen = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const box = e.target as HTMLElement;
        if (!e.isIntersecting) box.replaceChildren();
        else if (!box.firstChild) void draw(box, Number(box.dataset.page)).catch(() => {});
      }
    },
    { root: node, rootMargin: "100% 0px" }
  );
  for (let n = 1; n <= pdf.numPages; n += 1) {
    const box = el("div", { className: "pdf-page" });
    box.dataset.page = String(n);
    box.style.aspectRatio = `${first.width} / ${first.height}`;
    node.append(box);
    seen.observe(box);
  }

  return {
    node,
    dispose() {
      seen.disconnect();
      void task.destroy();
    },
  };
}
