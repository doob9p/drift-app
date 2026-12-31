/** Read-only views of the documents open on the Mac's board. */
import type { RemoteDoc } from "../shared/remote-core";
import { call } from "./api";
import { el } from "./dom";
import { markdownInto } from "./markdown";
import { t } from "./strings";

const ICONS: Record<RemoteDoc["kind"], string> = { pdf: "PDF", sheet: "XLS", image: "IMG", markdown: "MD", text: "TXT" };

export function docList(onOpen: (doc: RemoteDoc) => void): HTMLElement {
  const list = el("div", { className: "scroll list" }, el("p", { className: "message", textContent: t("loading") }));
  void call("/api/docs").then((res) => {
    const docs = (res.body.docs ?? null) as RemoteDoc[] | null;
    if (!docs?.length) {
      list.replaceChildren(el("p", { className: "message", textContent: docs ? t("noDocs") : t("offline") }));
      return;
    }
    list.replaceChildren(
      ...docs.map((d) =>
        el(
          "button",
          { type: "button", className: "row", onclick: () => onOpen(d) },
          el("i", { className: "avatar doc", textContent: ICONS[d.kind] }),
          el("span", {}, el("b", { textContent: d.title }), el("small", { textContent: d.name }))
        )
      )
    );
  });
  return list;
}

const docUrl = (id: string) => `/api/doc?${new URLSearchParams({ id })}`;

async function fetchDoc(id: string): Promise<Response> {
  const res = await fetch(docUrl(id), {
    credentials: "same-origin",
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(res.status === 413 ? t("tooBig") : t("docFailed"));
  return res;
}

async function sheet(data: Uint8Array, name: string): Promise<HTMLElement> {
  const { parseWorkbook } = await import("../renderer/sheet-model");
  const book = parseWorkbook(data, name);
  const table = el("div", { className: "sheet-table" });
  const tabs = el("div", { className: "sheet-tabs", hidden: book.sheetNames.length < 2 });
  const show = (sheetName: string) => {
    const s = book.sheet(sheetName);
    for (const b of tabs.children) b.classList.toggle("on", b.textContent === sheetName);
    table.replaceChildren(
      el(
        "table",
        {},
        el("tbody", {}, ...s.rows.map((row) =>
          el("tr", {}, el("th", { textContent: String(row.n) }), ...row.cells.map((c) =>
            el("td", {
              textContent: c.text,
              className: c.num ? "num" : "",
              colSpan: c.colSpan ?? 1,
              rowSpan: c.rowSpan ?? 1,
            })
          ))
        ))
      ),
      s.truncated ? el("p", { className: "message", textContent: t("truncated") }) : ""
    );
    table.scrollTo(0, 0);
  };
  tabs.append(...book.sheetNames.map((n) => el("button", { type: "button", textContent: n, onclick: () => show(n) })));
  show(book.sheetNames[0]!);
  return el("div", { className: "sheet" }, table, tabs);
}

/** `dispose` frees what the view holds (PDF pages, object URLs). */
export function docView(doc: RemoteDoc): { node: HTMLElement; dispose: () => void } {
  const node = el("div", { className: "body viewer" }, el("p", { className: "message", textContent: t("loading") }));
  let release = () => {};
  let disposed = false;

  async function load(): Promise<void> {
    if (doc.kind === "pdf") {
      const { pdfPages } = await import("./pdf");
      const pdf = await pdfPages(docUrl(doc.id));
      release = pdf.dispose;
      node.replaceChildren(pdf.node);
      if (disposed) release();
      return;
    }
    const res = await fetchDoc(doc.id);
    if (doc.kind === "text" || doc.kind === "markdown") {
      const text = await res.text();
      node.replaceChildren(
        doc.kind === "markdown"
          ? markdownInto(el("article", { className: "scroll page" }), text)
          : el("pre", { className: "scroll page", textContent: text })
      );
    } else if (doc.kind === "image") {
      const url = URL.createObjectURL(await res.blob());
      release = () => URL.revokeObjectURL(url);
      node.replaceChildren(el("div", { className: "scroll page" }, el("img", { src: url, alt: doc.title })));
    } else {
      const data = new Uint8Array(await res.arrayBuffer());
      node.replaceChildren(await sheet(data, doc.name));
    }
    if (disposed) release();
  }

  load().catch((err: unknown) => {
    // pdf.js reports the server's answer as `status`; fetchDoc as the message.
    const big = err instanceof Error && ((err as { status?: number }).status === 413 || err.message === t("tooBig"));
    node.replaceChildren(el("p", { className: "message", textContent: big ? t("tooBig") : t("docFailed") }));
  });

  return {
    node,
    dispose() {
      disposed = true;
      release();
    },
  };
}
