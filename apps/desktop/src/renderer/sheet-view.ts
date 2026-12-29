/**
 * Read-only spreadsheet view inside a board card: one HTML table for the active
 * sheet plus Excel-like sheet tabs. File text only ever goes in via textContent.
 */
import type { SheetData, Workbook } from "./sheet-model.js";

export const SHEET_ZOOM_MIN = 0.5;
export const SHEET_ZOOM_MAX = 2.5;

export type SheetViewer = {
  /** (Re)read the file. Keeps the active sheet and scroll position. */
  load: () => Promise<void>;
  getZoom: () => number;
  setZoom: (zoom: number) => void;
};

export function mountSheetViewer(
  body: HTMLElement,
  tabs: HTMLElement,
  opts: {
    path: string;
    sheet?: string;
    zoom?: number;
    read: (path: string) => Promise<{ data: Uint8Array } | { error: string }>;
    onSheet: (name: string) => void;
    onZoom: (zoom: number) => void;
    text: {
      loading: string;
      empty: string;
      error: (code: string) => string;
      truncated: (rows: number, cols: number) => string;
    };
  }
): SheetViewer {
  let workbook: Workbook | null = null;
  let active = opts.sheet;
  let zoom = opts.zoom ?? 1;
  let request = 0;

  const message = (text: string, isError = false): void => {
    const p = document.createElement("p");
    p.className = isError ? "sheet-status is-error" : "sheet-status";
    p.textContent = text;
    body.replaceChildren(p);
  };

  const applyZoom = (): void => {
    const table = body.querySelector<HTMLElement>(".sheet-table");
    if (table) table.style.zoom = String(zoom);
  };

  const render = (): void => {
    if (!workbook) return;
    const name = active && workbook.sheetNames.includes(active) ? active : workbook.sheetNames[0]!;
    active = name;
    tabs.hidden = workbook.sheetNames.length < 2;
    tabs.replaceChildren(
      ...workbook.sheetNames.map((n) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = n === name ? "sheet-tab is-active" : "sheet-tab";
        btn.textContent = n;
        btn.setAttribute("aria-pressed", String(n === name));
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (n === active) return;
          active = n;
          opts.onSheet(n);
          render();
          body.scrollTo(0, 0);
        });
        return btn;
      })
    );
    let data: SheetData;
    try {
      data = workbook.sheet(name);
    } catch (err) {
      message(opts.text.error(err instanceof Error ? err.message : String(err)), true);
      return;
    }
    if (!data.rows.length) {
      message(opts.text.empty);
      return;
    }
    const nodes: Node[] = [buildTable(data)];
    if (data.truncated) {
      const note = document.createElement("p");
      note.className = "sheet-status";
      note.textContent = opts.text.truncated(data.truncated.rows, data.truncated.cols);
      nodes.push(note);
    }
    body.replaceChildren(...nodes);
    applyZoom();
  };

  return {
    async load() {
      const mine = ++request;
      const { scrollLeft, scrollTop } = body;
      if (!workbook) message(opts.text.loading);
      try {
        const res = await opts.read(opts.path);
        if (mine !== request) return;
        if ("error" in res) throw new Error(res.error);
        const { parseWorkbook } = await import("./sheet-model.js");
        if (mine !== request) return;
        workbook = parseWorkbook(res.data, opts.path);
        render();
        body.scrollTo(scrollLeft, scrollTop);
      } catch (err) {
        if (mine !== request) return;
        workbook = null;
        tabs.hidden = true;
        message(opts.text.error(err instanceof Error ? err.message : String(err)), true);
      }
    },
    getZoom: () => zoom,
    setZoom(next) {
      zoom = Math.round(Math.min(SHEET_ZOOM_MAX, Math.max(SHEET_ZOOM_MIN, next)) * 100) / 100;
      applyZoom();
      opts.onZoom(zoom);
    },
  };
}

function buildTable(data: SheetData): HTMLTableElement {
  const table = document.createElement("table");
  table.className = "sheet-table";
  const colgroup = document.createElement("colgroup");
  const rowHead = document.createElement("col");
  rowHead.style.width = "44px";
  colgroup.append(rowHead);
  const head = table.createTHead().insertRow();
  head.append(document.createElement("th"));
  let width = 44;
  for (const col of data.cols) {
    const c = document.createElement("col");
    c.style.width = `${col.width}px`;
    colgroup.append(c);
    width += col.width;
    const th = document.createElement("th");
    th.textContent = col.label;
    head.append(th);
  }
  table.prepend(colgroup);
  table.style.width = `${width}px`;
  const tbody = table.createTBody();
  for (const row of data.rows) {
    const tr = tbody.insertRow();
    const th = document.createElement("th");
    th.textContent = String(row.n);
    tr.append(th);
    for (const cell of row.cells) {
      const td = tr.insertCell();
      td.textContent = cell.text;
      // Full text of a clipped cell.
      if (cell.text.length > 8) td.title = cell.text;
      if (cell.num) td.className = "is-num";
      if (cell.colSpan) td.colSpan = cell.colSpan;
      if (cell.rowSpan) td.rowSpan = cell.rowSpan;
    }
  }
  return table;
}
