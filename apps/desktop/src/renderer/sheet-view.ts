/**
 * Spreadsheet view inside a board card: one HTML table for the active sheet, a
 * formula bar, cell editing and Excel-like sheet tabs. File text only ever goes
 * in via textContent / value.
 */
import type { CellEdits, SheetData, Workbook } from "./sheet-model.js";
import {
  colName,
  encodeField,
  fieldValue,
  parseDelimited,
  shiftFormula,
  type SheetEdit,
  type SheetWidth,
} from "../shared/sheet-input.js";
import { icons } from "./icons.js";
import {
  cellsIn,
  rangeOf,
  stepMatch,
  textMatches,
  usedSize,
  type Pos,
  type Range,
  type Whole,
} from "./sheet-select.js";

export const SHEET_ZOOM_MIN = 0.5;
export const SHEET_ZOOM_MAX = 2.5;
const COL_MIN = 24;
const COL_MAX = 600;
const ROW_HEAD_PX = 44;

/** Column widths the user set, per sheet: column index → px. */
export type SheetWidths = Record<string, Record<string, number>>;

export type SheetFile = {
  data: Uint8Array;
  version?: string;
  text?: string;
  readonly?: boolean;
  wrap?: Record<string, string[]>;
};

export type SheetWrite = {
  path: string;
  base: Uint8Array;
  version: string;
  edits: SheetEdit[];
  widths: SheetWidth[];
  force?: boolean;
};

export type SheetViewer = {
  /** (Re)read the file. Keeps the active sheet and scroll position, and unsaved edits. */
  load: () => Promise<void>;
  /** The refresh button: asks before unsaved edits are dropped. */
  reload: () => Promise<void>;
  save: () => Promise<boolean>;
  isDirty: () => boolean;
  /** True when the card may be closed; asks about unsaved edits. */
  confirmClose: () => Promise<boolean>;
  getZoom: () => number;
  setZoom: (zoom: number) => void;
  /** ⌘F: show the find bar for the active sheet. */
  find: () => void;
};

type Change = { r: number; c: number; before: string; after: string };
type Op =
  | { sheet: string; cells: Change[] }
  | { sheet: string; col: number; before: number | undefined; after: number | undefined };

/** `at` = visible position, `r`/`c` = cell of the file. */
type Spot = { td: HTMLTableCellElement; ri: number; ci: number; r: number; c: number };

type Mode = "idle" | "enter" | "edit" | "bar";

export function mountSheetViewer(
  body: HTMLElement,
  tabs: HTMLElement,
  bar: HTMLElement,
  opts: {
    path: string;
    sheet?: string;
    zoom?: number;
    widths?: SheetWidths;
    read: (path: string) => Promise<SheetFile | { error: string }>;
    write: (
      req: SheetWrite
    ) => Promise<(SheetFile & { ok: true }) | { conflict: "changed" | "deleted" } | { error: string }>;
    onSheet: (name: string) => void;
    onZoom: (zoom: number) => void;
    onWidths: (widths: SheetWidths | undefined) => void;
    onDirty: (dirty: boolean) => void;
    askConflict: (kind: "changed" | "deleted") => Promise<"overwrite" | "reload" | "cancel">;
    askDiscard: () => Promise<boolean>;
    askClose: () => Promise<"save" | "discard" | "cancel">;
    notify: (text: string, kind: "ok" | "error" | "info") => void;
    openMenu: (x: number, y: number, items: Array<{ label: string; run: () => void }>) => void;
    readClipboard: () => Promise<string>;
    writeClipboard: (text: string) => Promise<boolean>;
    text: {
      loading: string;
      empty: string;
      error: (code: string) => string;
      truncated: (rows: number, cols: number) => string;
      readOnly: string;
      locked: string;
      saved: string;
      saveError: (code: string) => string;
      cut: string;
      copy: string;
      paste: string;
      clear: string;
      find: string;
      findNext: string;
      findPrev: string;
      findClose: string;
    };
  }
): SheetViewer {
  let workbook: Workbook | null = null;
  let file: SheetFile | null = null;
  let active = opts.sheet;
  let zoom = opts.zoom ?? 1;
  let request = 0;
  let parse: typeof import("./sheet-model.js").parseWorkbook;

  const edits = new Map<string, Map<string, string>>();
  let undoStack: Op[] = [];
  let redoStack: Op[] = [];
  const widths: SheetWidths = structuredClone(opts.widths ?? {});
  let widthsChanged = false;
  let saving: Promise<boolean> | null = null;
  let dirtyShown = false;

  let data: SheetData | null = null;
  let table: HTMLTableElement | null = null;
  /** grid[ri][ci]: the cell drawn at a visible position (merges repeat). */
  let grid: Spot[][] = [];
  /**
   * `ri`/`ci` = the active cell, `end` = the far corner of the selected range.
   * `start` = the near corner, when the active cell is not on it.
   */
  type Cursor = Pos & { start?: Pos; end?: Pos; whole?: Whole };
  const cursors = new Map<string, Cursor>();
  let tabFrom: number | null = null;
  let mode: Mode = "idle";
  /** The cell being edited. */
  let editing: Spot | null = null;
  /** The last block copied here, so its formulas can move with a paste. */
  let copied: { text: string; cells: Array<Array<{ formula: string; r: number; c: number } | null>> } | null = null;

  const host = document.createElement("div");
  host.className = "sheet-grid";
  const editor = document.createElement("textarea");
  editor.className = "sheet-editor is-idle";
  editor.spellcheck = false;
  editor.rows = 1;
  const ref = document.createElement("span");
  ref.className = "sheet-ref";
  const fx = document.createElement("textarea");
  fx.className = "sheet-fx";
  fx.spellcheck = false;
  fx.rows = 1;
  bar.replaceChildren(ref, fx);

  // A row of its own above the grid, so it never covers a match.
  const findBar = document.createElement("div");
  findBar.className = "sheet-find";
  findBar.hidden = true;
  const findInput = document.createElement("input");
  findInput.type = "text";
  findInput.className = "cm-simple-find-input";
  findInput.placeholder = opts.text.find;
  findInput.autocomplete = "off";
  findInput.spellcheck = false;
  const findCount = document.createElement("span");
  findCount.className = "sheet-find-count";
  const findButton = (icon: string, label: string, run: () => void): HTMLButtonElement => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cm-simple-find-btn";
    btn.innerHTML = icon;
    btn.title = label;
    btn.setAttribute("aria-label", label);
    // Focus stays in the input.
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      run();
    });
    return btn;
  };
  findBar.append(
    findInput,
    findCount,
    findButton(icons.chevronUp(14), opts.text.findPrev, () => runFind(-1)),
    findButton(icons.chevronDown(14), opts.text.findNext, () => runFind(1)),
    findButton(icons.close(14), opts.text.findClose, () => closeFind())
  );
  body.before(findBar);

  const readOnly = (): boolean => !!file?.readonly;
  const sheetEdits = (name = active!): Map<string, string> => {
    let map = edits.get(name);
    if (!map) edits.set(name, (map = new Map()));
    return map;
  };
  const valueAt = (r: number, c: number): string =>
    edits.get(active!)?.get(`${r}:${c}`) ?? workbook!.cell(active!, r, c).input;

  const pending = (): boolean =>
    mode !== "idle" && !!editing && (mode === "bar" ? fx : editor).value !== valueAt(editing.r, editing.c);
  const isDirty = (): boolean => [...edits.values()].some((m) => m.size) || pending();
  const syncDirty = (): void => {
    const next = isDirty();
    if (next === dirtyShown) return;
    dirtyShown = next;
    opts.onDirty(next);
  };

  const message = (text: string, isError = false): void => {
    const p = document.createElement("p");
    p.className = isError ? "sheet-status is-error" : "sheet-status";
    p.textContent = text;
    bar.hidden = true;
    findBar.hidden = true;
    table = null;
    body.replaceChildren(p);
  };

  /* ── Drawing ── */

  const widthOf = (col: { c: number; width: number }): number => widths[active!]?.[col.c] ?? col.width;

  const paint = (spot: Spot): void => {
    const { td, r, c } = spot;
    const info = workbook!.cell(active!, r, c);
    const value = edits.get(active!)?.get(`${r}:${c}`);
    const look = value === undefined ? info : workbook!.preview(active!, r, c, value);
    td.textContent = look.text;
    td.classList.toggle("is-num", look.num);
    td.classList.toggle("is-wrap", info.wrap || (!!value && value.includes("\n")));
  };

  const applyZoom = (): void => {
    if (table) table.style.zoom = String(zoom);
    editor.style.fontSize = `${0.75 * zoom}rem`;
    placeEditor();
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
          commit();
          active = n;
          tabFrom = null;
          opts.onSheet(n);
          render();
          body.scrollTo(0, 0);
        });
        return btn;
      })
    );
    try {
      data = workbook.sheet(name, { edits: edits.get(name) as CellEdits | undefined, pad: !readOnly() });
    } catch (err) {
      message(opts.text.error(err instanceof Error ? err.message : String(err)), true);
      return;
    }
    if (!data.rows.length || !data.cols.length) {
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
    host.replaceChildren(...nodes);
    // The editor stays in place across redraws, or it would lose focus.
    if (editor.parentElement !== body || host.parentElement !== body) body.replaceChildren(host, editor);
    bar.hidden = false;
    applyZoom();
    const at = cursor();
    select(at.ri, at.ci, false);
    if (at.end) {
      cursors.set(active!, { ...at, ...clamp(at), end: clamp(at.end) });
      highlight();
    }
    if (!findBar.hidden) runFind(null);
  };

  function buildTable(sheet: SheetData): HTMLTableElement {
    const el = document.createElement("table");
    el.className = "sheet-table";
    const colgroup = document.createElement("colgroup");
    const rowHead = document.createElement("col");
    rowHead.style.width = `${ROW_HEAD_PX}px`;
    colgroup.append(rowHead);
    const head = el.createTHead().insertRow();
    head.append(document.createElement("th"));
    let total = ROW_HEAD_PX;
    sheet.cols.forEach((col, i) => {
      const c = document.createElement("col");
      c.style.width = `${widthOf(col)}px`;
      colgroup.append(c);
      total += widthOf(col);
      const th = document.createElement("th");
      th.textContent = col.label;
      const grip = document.createElement("span");
      grip.className = "sheet-col-grip";
      grip.addEventListener("pointerdown", (e) => startResize(e, i));
      grip.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        autoFit(i);
      });
      th.append(grip);
      head.append(th);
    });
    el.prepend(colgroup);
    el.style.width = `${total}px`;
    const tbody = el.createTBody();
    grid = sheet.rows.map(() => []);
    sheet.rows.forEach((row, ri) => {
      const tr = tbody.insertRow();
      const th = document.createElement("th");
      th.textContent = String(row.n);
      tr.append(th);
      row.cells.forEach((cell, i) => {
        const td = tr.insertCell();
        if (cell.colSpan) td.colSpan = cell.colSpan;
        if (cell.rowSpan) td.rowSpan = cell.rowSpan;
        const { r, c } = row.src[i]!;
        const spot: Spot = { td, ri, ci: row.at[i]!, r, c };
        for (let y = 0; y < (cell.rowSpan ?? 1); y++) {
          for (let x = 0; x < (cell.colSpan ?? 1); x++) grid[ri + y]![spot.ci + x] = spot;
        }
        td.dataset.at = `${ri}:${spot.ci}`;
        paint(spot);
      });
    });
    table = el;
    return el;
  }

  /* ── Selection ── */

  const cursor = (): Cursor => cursors.get(active!) ?? { ri: 0, ci: 0 };
  const current = (): Spot | null => (table ? (grid[cursor().ri]?.[cursor().ci] ?? null) : null);

  const showBar = (spot: Spot): void => {
    ref.textContent = `${colName(spot.c)}${spot.r + 1}`;
    fx.value = valueAt(spot.r, spot.c);
    fx.readOnly = readOnly();
  };

  const clamp = ({ ri, ci }: Pos): Pos => ({
    ri: Math.min(grid.length - 1, Math.max(0, ri)),
    ci: Math.min(data!.cols.length - 1, Math.max(0, ci)),
  });

  const range = (): Range => {
    const at = cursor();
    return rangeOf(grid, at.start ?? at, at.end ?? at, at.whole);
  };

  function highlight(): void {
    if (!table) return;
    table
      .querySelectorAll(".is-selected, .is-head, .is-in-range")
      .forEach((el) => el.classList.remove("is-selected", "is-head", "is-in-range"));
    const spot = current();
    if (!spot) return;
    spot.td.classList.add("is-selected");
    const box = cursor().end ? range() : null;
    const head = table.tHead!.rows[0]!.cells;
    const rows = table.tBodies[0]!.rows;
    if (!box) {
      head[spot.ci + 1]?.classList.add("is-head");
      rows[spot.ri]!.cells[0]!.classList.add("is-head");
      return;
    }
    for (let x = box.left; x <= box.right; x++) head[x + 1]?.classList.add("is-head");
    for (let y = box.top; y <= box.bottom; y++) {
      rows[y]!.cells[0]!.classList.add("is-head");
    }
    // A merge that only reaches into a picked row / column stays unmarked.
    for (const s of selected()) s.td.classList.add("is-in-range");
  }

  function select(ri: number, ci: number, scroll = true): void {
    if (!table || !grid.length) return;
    cursors.set(active!, clamp({ ri, ci }));
    const spot = current()!;
    highlight();
    showBar(spot);
    if (scroll) reveal(spot.td);
    placeEditor();
  }

  /** Stretch the selection from the active cell to another one. */
  function extend(to: Pos, whole?: Whole): void {
    if (!table || !grid.length) return;
    const { ri, ci, start } = cursor();
    const end = clamp(to);
    const one = !whole && !start && end.ri === ri && end.ci === ci;
    cursors.set(active!, one ? { ri, ci } : { ri, ci, start, end, whole });
    highlight();
  }

  const lastRow = (): number => grid.length - 1;
  const lastCol = (): number => data!.cols.length - 1;

  /** Whole columns / rows between two headers, or everything. */
  function pick(whole: Whole, from: number, to: number = from): void {
    if (!table || !grid.length) return;
    const start = { ri: whole === "row" ? from : 0, ci: whole === "col" ? from : 0 };
    const end = { ri: whole === "row" ? to : lastRow(), ci: whole === "col" ? to : lastCol() };
    // Typing goes to the active cell, so it must not be a merge reaching in from outside.
    const box = rangeOf(grid, start, end, whole);
    const own = cellsIn(grid, box).flatMap((row) => row.filter((s): s is Spot => !!s));
    const first = own.find((s) => (whole === "row" ? s.ri === start.ri : s.ci === start.ci)) ?? own[0] ?? start;
    cursors.set(active!, { ri: first.ri, ci: first.ci, start, end, whole });
    highlight();
    showBar(current()!);
    placeEditor();
  }

  /** Shift+arrow: move the far corner until the selection changes. */
  function stretch(dr: number, dc: number, toEdge: boolean): void {
    let end = cursor().end ?? cursor();
    const before = JSON.stringify(range());
    for (;;) {
      const next = clamp({
        ri: toEdge && dr ? (dr < 0 ? 0 : lastRow()) : end.ri + dr,
        ci: toEdge && dc ? (dc < 0 ? 0 : lastCol()) : end.ci + dc,
      });
      const stuck = next.ri === end.ri && next.ci === end.ci;
      end = next;
      extend(end);
      if (stuck || toEdge || JSON.stringify(range()) !== before) break;
    }
    reveal(grid[end.ri]![end.ci]!.td);
  }

  /** Box of a cell in the scroll area's own pixels, whatever the board zoom is. */
  const boxOf = (td: HTMLElement) => {
    const outer = body.getBoundingClientRect();
    const rect = td.getBoundingClientRect();
    const scale = body.offsetWidth ? outer.width / body.offsetWidth : 1;
    return {
      left: (rect.left - outer.left) / scale + body.scrollLeft,
      top: (rect.top - outer.top) / scale + body.scrollTop,
      width: rect.width / scale,
      height: rect.height / scale,
    };
  };

  function reveal(td: HTMLElement): void {
    const box = boxOf(td);
    // The sticky headers cover the top and left edges.
    const headW = ROW_HEAD_PX * zoom;
    const headH = 22 * zoom;
    if (box.left - headW < body.scrollLeft) body.scrollLeft = box.left - headW;
    else if (box.left + box.width > body.scrollLeft + body.clientWidth) {
      body.scrollLeft = Math.min(box.left - headW, box.left + box.width - body.clientWidth);
    }
    if (box.top - headH < body.scrollTop) body.scrollTop = box.top - headH;
    else if (box.top + box.height > body.scrollTop + body.clientHeight) {
      body.scrollTop = Math.min(box.top - headH, box.top + box.height - body.clientHeight);
    }
  }

  /** The editor sits on its cell and grows until the whole text shows. */
  function placeEditor(): void {
    const spot = mode === "idle" ? current() : editing;
    if (!spot?.td.isConnected) return;
    const box = boxOf(spot.td);
    const style = editor.style;
    style.left = `${box.left}px`;
    style.top = `${box.top}px`;
    if (mode === "idle" || mode === "bar") {
      // Invisible but focused, so typing (and Korean composition) starts here.
      style.width = `${box.width}px`;
      style.height = `${box.height}px`;
      return;
    }
    const room = Math.max(box.width, body.clientWidth - 8);
    style.whiteSpace = "pre";
    style.width = "0px";
    const width = Math.min(room, Math.max(box.width, editor.scrollWidth + 12));
    style.whiteSpace = "pre-wrap";
    style.width = `${width}px`;
    style.left = `${Math.max(body.scrollLeft, Math.min(box.left, body.scrollLeft + body.clientWidth - width))}px`;
    style.height = "0px";
    const height = Math.min(Math.max(box.height, editor.scrollHeight + 2), Math.max(box.height, body.clientHeight - 8));
    style.height = `${height}px`;
    style.top = `${Math.max(body.scrollTop, Math.min(box.top, body.scrollTop + body.clientHeight - height))}px`;
  }

  const move = (dr: number, dc: number): void => {
    const spot = current();
    if (!spot) return;
    let { ri, ci } = cursor();
    // Leaving a merged cell steps over all of it.
    if (dr > 0) ri = spot.ri + spot.td.rowSpan - 1;
    if (dr < 0) ri = spot.ri;
    if (dc > 0) ci = spot.ci + spot.td.colSpan - 1;
    if (dc < 0) ci = spot.ci;
    select(ri + dr, ci + dc);
  };

  /* ── Find ── */

  /** Marks the matches of the active sheet; `dir` null only marks, without moving. */
  function runFind(dir: -1 | 0 | 1 | null): void {
    table?.querySelectorAll(".is-match").forEach((el) => el.classList.remove("is-match"));
    const query = findInput.value;
    // What is drawn is what gets searched: a merged cell once, hidden rows not at all.
    const hits = table
      ? [...new Set(grid.flat())].filter((s) => textMatches(s.td.textContent ?? "", query))
      : [];
    hits.sort((a, b) => a.ri - b.ri || a.ci - b.ci);
    for (const s of hits) s.td.classList.add("is-match");
    if (dir !== null) {
      const next = hits[stepMatch(hits, current() ?? { ri: 0, ci: 0 }, dir)];
      if (next) select(next.ri, next.ci);
    }
    const at = current();
    findCount.textContent = query ? `${at ? hits.indexOf(at) + 1 : 0}/${hits.length}` : "";
  }

  function openFind(): void {
    if (!table) return;
    commit();
    findBar.hidden = false;
    findInput.focus({ preventScroll: true });
    findInput.select();
    runFind(null);
  }

  function closeFind(): void {
    findBar.hidden = true;
    table?.querySelectorAll(".is-match").forEach((el) => el.classList.remove("is-match"));
    if (table) editor.focus({ preventScroll: true });
  }

  findInput.addEventListener("input", () => runFind(0));
  findInput.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (!mod) e.stopPropagation();
    if (composing(e)) return;
    if (e.key === "Escape") closeFind();
    else if (e.key === "Enter" || (mod && e.code === "KeyG")) runFind(e.shiftKey ? -1 : 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  /* ── Changing cells ── */

  const blocked = (spot: { r: number; c: number }): boolean => {
    if (readOnly()) opts.notify(opts.text.readOnly, "info");
    else if (workbook!.cell(active!, spot.r, spot.c).locked) opts.notify(opts.text.locked, "info");
    else return false;
    return true;
  };

  const put = (name: string, r: number, c: number, value: string): void => {
    const map = sheetEdits(name);
    if (value === workbook!.cell(name, r, c).input) map.delete(`${r}:${c}`);
    else map.set(`${r}:${c}`, value);
  };

  const refresh = (changes: Array<{ r: number; c: number }>): void => {
    if (!data) return;
    // Near the edge: redraw so there is room to go on.
    const lastRow = data.rows.at(-1)!.n - 1;
    const lastCol = data.cols.at(-1)!.c;
    const grow = !data.truncated && changes.some(({ r, c }) => r >= lastRow - 1 || c >= lastCol);
    if (grow) return render();
    const spots = new Set(grid.flat());
    for (const spot of spots) if (changes.some((x) => x.r === spot.r && x.c === spot.c)) paint(spot);
    const spot = current();
    if (spot) showBar(spot);
    placeEditor();
    if (!findBar.hidden) runFind(null);
  };

  const apply = (cells: Array<{ r: number; c: number; value: string }>): void => {
    const changes = cells
      .map(({ r, c, value }) => ({ r, c, before: valueAt(r, c), after: value }))
      .filter((x) => x.before !== x.after);
    if (!changes.length) return;
    for (const x of changes) put(active!, x.r, x.c, x.after);
    undoStack.push({ sheet: active!, cells: changes });
    redoStack = [];
    refresh(changes);
    syncDirty();
  };

  const setWidth = (name: string, col: number, px: number | undefined): void => {
    const map = { ...widths[name] };
    if (px === undefined) delete map[col];
    else map[col] = px;
    if (Object.keys(map).length) widths[name] = map;
    else delete widths[name];
    widthsChanged = true;
    opts.onWidths(Object.keys(widths).length ? structuredClone(widths) : undefined);
  };

  const step = (from: Op[], to: Op[], back: boolean): void => {
    const op = from.pop();
    if (!op || !workbook) return;
    to.push(op);
    const switched = op.sheet !== active;
    active = op.sheet;
    if (switched) opts.onSheet(op.sheet);
    if ("col" in op) {
      setWidth(op.sheet, op.col, back ? op.before : op.after);
      render();
    } else {
      for (const x of op.cells) put(op.sheet, x.r, x.c, back ? x.before : x.after);
      if (switched) render();
      else refresh(op.cells);
      const first = grid.flat().find((s) => s.r === op.cells[0]!.r && s.c === op.cells[0]!.c);
      if (first) select(first.ri, first.ci);
    }
    syncDirty();
  };
  const undo = (): void => step(undoStack, redoStack, true);
  const redo = (): void => step(redoStack, undoStack, false);

  /* ── Editing ── */

  const beginEdit = (next: "enter" | "edit" | "bar", keepTyped = false): boolean => {
    const spot = current();
    if (!spot || blocked(spot)) return false;
    editing = spot;
    mode = next;
    if (next !== "bar") {
      editor.classList.remove("is-idle");
      if (!keepTyped) editor.value = valueAt(spot.r, spot.c);
      placeEditor();
      if (next === "edit") editor.setSelectionRange(editor.value.length, editor.value.length);
    }
    return true;
  };

  const endEdit = (): void => {
    mode = "idle";
    editing = null;
    editor.value = "";
    editor.classList.add("is-idle");
    const spot = current();
    if (spot) showBar(spot);
    placeEditor();
  };

  /** Keep what is being typed. */
  function commit(): void {
    if (mode === "idle" || !editing) return;
    const { r, c } = editing;
    const value = (mode === "bar" ? fx : editor).value;
    endEdit();
    apply([{ r, c, value }]);
    syncDirty();
  }

  const cancel = (): void => {
    endEdit();
    syncDirty();
  };

  const insertNewline = (box: HTMLTextAreaElement): void => {
    box.setRangeText("\n", box.selectionStart, box.selectionEnd, "end");
    box.dispatchEvent(new Event("input"));
  };

  const ARROWS: Record<string, [number, number]> = {
    ArrowUp: [-1, 0],
    ArrowDown: [1, 0],
    ArrowLeft: [0, -1],
    ArrowRight: [0, 1],
  };

  /** Keys shared by the cell editor and the formula bar while editing. */
  const editKeys = (e: KeyboardEvent, box: HTMLTextAreaElement): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      cancel();
      if (box === fx) editor.focus({ preventScroll: true });
    } else if (e.key === "Enter" && e.altKey) {
      e.preventDefault();
      insertNewline(box);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      commit();
      editor.focus({ preventScroll: true });
      if (e.key === "Tab") {
        tabFrom ??= cursor().ci;
        move(0, e.shiftKey ? -1 : 1);
      } else {
        // Enter after Tabs goes back to the column they started in.
        if (tabFrom !== null) select(cursor().ri, tabFrom, false);
        tabFrom = null;
        move(e.shiftKey ? -1 : 1, 0);
      }
    } else if (mode === "enter" && e.key.startsWith("Arrow") && !e.shiftKey) {
      e.preventDefault();
      commit();
      tabFrom = null;
      move(...ARROWS[e.key]!);
    }
  };

  const composing = (e: KeyboardEvent): boolean => e.isComposing || e.keyCode === 229;

  /** ⌘S, ⌘Z, ⇧⌘Z stay in the card. True when handled. */
  const chord = (e: KeyboardEvent): boolean => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return false;
    const code = e.code;
    if (code === "KeyS" && !e.shiftKey) void save();
    else if (mode === "idle" && code === "KeyZ") (e.shiftKey ? redo : undo)();
    else if (mode === "idle" && code === "KeyY") redo();
    // ⌘A picks the whole sheet, not the text of the hidden editor.
    else if (mode === "idle" && code === "KeyA") pick("all", 0);
    else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };

  editor.addEventListener("keydown", (e) => {
    if (chord(e)) return;
    if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
    // The IME owns Enter / arrows until the syllable is done.
    if (composing(e)) return;
    if (mode !== "idle") return editKeys(e, editor);
    if (e.metaKey || e.ctrlKey) {
      if (e.altKey || !e.key.startsWith("Arrow")) return;
      e.preventDefault();
      const { ri, ci } = cursor();
      const [dr, dc] = ARROWS[e.key]!;
      if (e.shiftKey) return stretch(dr, dc, true);
      select(dr ? (dr < 0 ? 0 : grid.length - 1) : ri, dc ? (dc < 0 ? 0 : data!.cols.length - 1) : ci);
      return;
    }
    if (e.shiftKey && e.key in ARROWS) {
      tabFrom = null;
      stretch(...ARROWS[e.key]!, false);
    } else if (e.key === "Escape" && cursor().end) {
      select(cursor().ri, cursor().ci, false);
    } else if (e.key in ARROWS) {
      tabFrom = null;
      move(...ARROWS[e.key]!);
    } else if (e.key === "Tab") {
      tabFrom ??= cursor().ci;
      move(0, e.shiftKey ? -1 : 1);
    } else if (e.key === "Enter") {
      if (tabFrom !== null) select(cursor().ri, tabFrom, false);
      tabFrom = null;
      move(e.shiftKey ? -1 : 1, 0);
    } else if (e.key === "Home") select(cursor().ri, 0);
    else if (e.key === "PageUp") select(cursor().ri - 15, cursor().ci);
    else if (e.key === "PageDown") select(cursor().ri + 15, cursor().ci);
    else if (e.key === "F2") beginEdit("edit");
    else if (e.key === "Delete" || e.key === "Backspace") clear();
    else return;
    e.preventDefault();
  });

  // Typing on a selected cell replaces its content.
  const typed = (): void => {
    if (mode === "idle" && !beginEdit("enter", true)) {
      editor.value = "";
      return;
    }
    if (mode !== "bar") {
      fx.value = editor.value;
      placeEditor();
      syncDirty();
    }
  };
  editor.addEventListener("compositionstart", () => {
    if (mode === "idle") beginEdit("enter", true);
  });
  editor.addEventListener("input", typed);
  // Edit menu undo / redo.
  editor.addEventListener("beforeinput", (e) => {
    if (mode !== "idle" || !e.inputType.startsWith("history")) return;
    e.preventDefault();
    (e.inputType === "historyUndo" ? undo : redo)();
  });
  editor.addEventListener("blur", () => {
    if (mode === "enter" || mode === "edit") commit();
  });

  fx.addEventListener("focus", () => {
    if (mode === "bar" || !table || readOnly()) return;
    const typing = mode === "idle" ? null : editor.value;
    commit();
    if (typing === null) beginEdit("bar");
    else showBar(current()!);
  });
  fx.addEventListener("keydown", (e) => {
    if (chord(e)) return;
    if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
    if (!composing(e) && mode === "bar") editKeys(e, fx);
  });
  fx.addEventListener("input", syncDirty);
  fx.addEventListener("blur", () => {
    if (mode === "bar") commit();
  });

  /* ── Clipboard ── */

  /** Cells of the selection that can be changed; says why when some cannot. */
  const writable = (spots: Spot[]): Spot[] => {
    if (!spots.length || (readOnly() && blocked(spots[0]!))) return [];
    const open = spots.filter((s) => !workbook!.cell(active!, s.r, s.c).locked);
    if (open.length < spots.length) opts.notify(opts.text.locked, "info");
    return open;
  };
  const selected = (): Spot[] => (current() ? cellsIn(grid, range()).flat().filter((s): s is Spot => !!s) : []);

  const clear = (): void => apply(writable(selected()).map(({ r, c }) => ({ r, c, value: "" })));

  /** The selection as tab separated text. */
  function copyBlock(): string {
    const spots = cellsIn(grid, range());
    const texts = spots.map((row) => row.map((s) => s?.td.textContent ?? ""));
    const size = usedSize(texts, cursor().whole);
    const text = texts
      .slice(0, size.rows)
      .map((row) => row.slice(0, size.cols).map((t) => encodeField(t, "\t")).join("\t"))
      .join("\n");
    const cells = spots.slice(0, size.rows).map((row) =>
      row.slice(0, size.cols).map((s) => {
        if (!s) return null;
        const info = workbook!.cell(active!, s.r, s.c);
        const typed = edits.get(active!)?.get(`${s.r}:${s.c}`);
        const formula = typed ?? (info.formula ? `=${info.formula}` : "");
        return formula.startsWith("=") ? { formula, r: s.r, c: s.c } : null;
      })
    );
    copied = { text, cells };
    return text;
  }

  /** The value a pasted field gives the cell at r/c. A copied formula moves with it, as in Excel. */
  const pasted = (text: string, raw: string, y: number, x: number, r: number, c: number): string => {
    const from = copied?.text === text.replace(/\r\n/g, "\n") ? copied.cells[y]?.[x] : null;
    return from ? `=${shiftFormula(from.formula.slice(1), r - from.r, c - from.c)}` : fieldValue(raw);
  };

  function paste(text: string): void {
    if (mode !== "idle" || !current() || !text) return;
    const box = range();
    if (readOnly()) return void blocked(current()!);
    const records = parseDelimited(text, "\t");
    // One value onto a selection fills all of it.
    if (cursor().end && records.length === 1 && records[0]!.raw.length === 1) {
      const raw = records[0]!.raw[0]!;
      apply(writable(selected()).map(({ r, c }) => ({ r, c, value: pasted(text, raw, 0, 0, r, c) })));
      return;
    }
    const cells: Array<{ r: number; c: number; value: string }> = [];
    let locked = false;
    records.forEach((record, y) => {
      record.raw.forEach((raw, x) => {
        // Below the drawn rows the block goes on; hidden rows / columns are skipped.
        const ri = box.top + y;
        const row = data!.rows[ri];
        const r = row ? row.n - 1 : data!.truncated ? null : data!.rows.at(-1)!.n + ri - data!.rows.length;
        const col = data!.cols[box.left + x];
        if (r === null || !col) return;
        const target = grid[ri]?.[box.left + x];
        // Only the first cell of a merge takes a value.
        if (target && (target.ri !== ri || target.ci !== box.left + x)) return;
        const at = { r: target?.r ?? r, c: target?.c ?? col.c };
        if (workbook!.cell(active!, at.r, at.c).locked) return void (locked = true);
        cells.push({ ...at, value: pasted(text, raw, y, x, at.r, at.c) });
      });
    });
    if (locked) opts.notify(opts.text.locked, "info");
    apply(cells);
  }

  const copy = (e: ClipboardEvent): boolean => {
    if (mode !== "idle" || !current() || !e.clipboardData) return false;
    e.clipboardData.setData("text/plain", copyBlock());
    e.preventDefault();
    return true;
  };
  editor.addEventListener("copy", copy);
  editor.addEventListener("cut", (e) => {
    if (copy(e)) clear();
  });
  editor.addEventListener("paste", (e) => {
    if (mode !== "idle" || !current()) return;
    e.preventDefault();
    paste(e.clipboardData?.getData("text/plain") ?? "");
  });

  /* ── Mouse ── */

  const spotFrom = (target: EventTarget | null): Spot | null => {
    const td = target instanceof Element ? target.closest<HTMLElement>("td[data-at]") : null;
    if (!td) return null;
    const [ri, ci] = td.dataset.at!.split(":").map(Number) as [number, number];
    return grid[ri]?.[ci] ?? null;
  };

  type Head = { whole: Whole; at: number };
  const headFrom = (target: EventTarget | null): Head | null => {
    const th = target instanceof Element ? target.closest<HTMLTableCellElement>("th") : null;
    if (!th || !table?.contains(th)) return null;
    const row = th.parentElement as HTMLTableRowElement;
    if (row.parentElement === table.tHead) {
      return th.cellIndex ? { whole: "col", at: th.cellIndex - 1 } : { whole: "all", at: 0 };
    }
    return { whole: "row", at: row.sectionRowIndex };
  };

  /** What a drag started on, while the button is down. */
  let drag: { whole?: Whole; from: number } | null = null;

  body.addEventListener("pointerdown", (e) => {
    drag = null;
    if (e.button !== 0) return;
    const spot = spotFrom(e.target);
    const head = spot ? null : headFrom(e.target);
    if (!spot && !head) return;
    // Keep focus in the hidden editor.
    e.preventDefault();
    commit();
    tabFrom = null;
    const at = cursor();
    if (spot) {
      if (e.shiftKey) extend(spot);
      else select(spot.ri, spot.ci, false);
      drag = { from: 0 };
    } else {
      const from = e.shiftKey && head!.whole !== "all" ? (head!.whole === "col" ? at.ci : at.ri) : head!.at;
      pick(head!.whole, from, head!.at);
      drag = { whole: head!.whole, from };
    }
    editor.focus({ preventScroll: true });
  });
  body.addEventListener("pointerover", (e) => {
    if (!drag || !(e.buttons & 1)) return;
    if (!drag.whole) {
      const spot = spotFrom(e.target);
      if (spot) extend(spot);
      return;
    }
    const head = headFrom(e.target);
    if (head?.whole === drag.whole && head.whole !== "all") pick(head.whole, drag.from, head.at);
  });
  body.addEventListener("contextmenu", (e) => {
    const spot = spotFrom(e.target);
    const head = spot ? null : headFrom(e.target);
    if (!spot && !head) return;
    e.preventDefault();
    e.stopPropagation();
    commit();
    // A right click inside the selection acts on all of it.
    const box = range();
    const within = (v: number, a: number, b: number) => v >= a && v <= b;
    const whole = cursor().whole;
    if (spot) {
      if (!within(spot.ri, box.top, box.bottom) || !within(spot.ci, box.left, box.right)) {
        select(spot.ri, spot.ci, false);
      }
    } else if (
      head!.whole === "col"
        ? !(whole === "col" && within(head!.at, box.left, box.right))
        : head!.whole === "row"
          ? !(whole === "row" && within(head!.at, box.top, box.bottom))
          : whole !== "all"
    ) {
      pick(head!.whole, head!.at);
    }
    editor.focus({ preventScroll: true });
    const toClipboard = async (): Promise<boolean> => {
      const text = copyBlock();
      return !!text && (await opts.writeClipboard(text));
    };
    const item = (label: string, run: () => unknown) => ({
      label,
      run: () => {
        editor.focus({ preventScroll: true });
        void run();
      },
    });
    const copyItem = item(opts.text.copy, toClipboard);
    opts.openMenu(
      e.clientX,
      e.clientY,
      readOnly()
        ? [copyItem]
        : [
            item(opts.text.cut, async () => {
              const sheet = active;
              if ((await toClipboard()) && active === sheet) clear();
            }),
            copyItem,
            item(opts.text.paste, async () => paste(await opts.readClipboard())),
            item(opts.text.clear, clear),
          ]
    );
  });
  body.addEventListener("click", (e) => {
    if (spotFrom(e.target) && mode === "idle") editor.focus({ preventScroll: true });
  });
  body.addEventListener("dblclick", (e) => {
    if (!spotFrom(e.target)) return;
    e.preventDefault();
    editor.focus({ preventScroll: true });
    beginEdit("edit");
  });

  /* ── Column widths ── */

  const showWidth = (i: number, px: number): void => {
    const cols = table!.querySelectorAll("col");
    cols[i + 1]!.style.width = `${px}px`;
    let total = 0;
    cols.forEach((col) => (total += parseFloat(col.style.width)));
    table!.style.width = `${total}px`;
    placeEditor();
  };

  const resize = (i: number, px: number): void => {
    const col = data!.cols[i]!;
    const before = widths[active!]?.[col.c];
    const next = Math.round(Math.min(COL_MAX, Math.max(COL_MIN, px)));
    showWidth(i, next);
    if (next === widthOf(col)) return;
    setWidth(active!, col.c, next);
    undoStack.push({ sheet: active!, col: col.c, before, after: next });
    redoStack = [];
  };

  function startResize(e: PointerEvent, i: number): void {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    commit();
    const grip = e.currentTarget as HTMLElement;
    const th = grip.parentElement!;
    const start = widthOf(data!.cols[i]!);
    // Screen px per table px (board zoom × sheet zoom).
    const scale = th.getBoundingClientRect().width / start || 1;
    const at = (x: number) => Math.min(COL_MAX, Math.max(COL_MIN, start + (x - e.clientX) / scale));
    const onMove = (ev: PointerEvent): void => showWidth(i, at(ev.clientX));
    const onUp = (ev: PointerEvent): void => {
      grip.removeEventListener("pointermove", onMove);
      grip.removeEventListener("pointerup", onUp);
      grip.removeEventListener("pointercancel", onUp);
      if (ev.type === "pointerup" && ev.clientX !== e.clientX) resize(i, at(ev.clientX));
      else showWidth(i, start);
    };
    grip.setPointerCapture(e.pointerId);
    grip.addEventListener("pointermove", onMove);
    grip.addEventListener("pointerup", onUp);
    grip.addEventListener("pointercancel", onUp);
  }

  function autoFit(i: number): void {
    const cells = new Set(grid.map((row) => row[i]).filter((s): s is Spot => !!s && s.td.colSpan === 1));
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = getComputedStyle(table!.rows[0]!.cells[0]!).font;
    const sample = cells.values().next().value;
    if (sample) ctx.font = getComputedStyle(sample.td).font;
    let max = 0;
    for (const { td } of cells) {
      for (const line of (td.textContent ?? "").split("\n")) max = Math.max(max, ctx.measureText(line).width);
    }
    // Padding and border of a cell.
    if (max) resize(i, Math.ceil(max) + 14);
  }

  /* ── File ── */

  const open = (next: SheetFile): void => {
    workbook = parse(next.data, opts.path, next);
    file = next;
  };

  const discard = (): void => {
    if (mode !== "idle") endEdit();
    edits.clear();
    undoStack = [];
    redoStack = [];
    syncDirty();
  };

  async function load(): Promise<void> {
    if (isDirty()) return;
    const mine = ++request;
    const { scrollLeft, scrollTop } = body;
    if (!workbook) message(opts.text.loading);
    try {
      const res = await opts.read(opts.path);
      if (mine !== request) return;
      if ("error" in res) throw new Error(res.error);
      ({ parseWorkbook: parse } = await import("./sheet-model.js"));
      // Typed into the old copy meanwhile: keep it.
      if (mine !== request || isDirty()) return;
      // Cells may have moved in the new content.
      if (file && file.version !== res.version) {
        undoStack = [];
        redoStack = [];
      }
      if (mode !== "idle") endEdit();
      open(res);
      render();
      body.scrollTo(scrollLeft, scrollTop);
    } catch (err) {
      if (mine !== request) return;
      workbook = null;
      file = null;
      tabs.hidden = true;
      message(opts.text.error(err instanceof Error ? err.message : String(err)), true);
    }
  }

  async function write(force: boolean): Promise<boolean> {
    if (!workbook || !file?.version) return false;
    const sent: SheetEdit[] = [];
    for (const [sheet, map] of edits) {
      for (const [key, value] of map) {
        const [r, c] = key.split(":").map(Number) as [number, number];
        sent.push({ sheet, r, c, value });
      }
    }
    const sizes = /\.(xlsx|xlsm)$/i.test(opts.path)
      ? Object.entries(widths).flatMap(([sheet, map]) =>
          Object.entries(map).map(([c, px]) => ({ sheet, c: Number(c), px }))
        )
      : [];
    if (!sent.length && !(widthsChanged && sizes.length)) return true;
    const res = await opts.write({
      path: opts.path,
      base: file.data,
      version: file.version,
      edits: sent,
      widths: sizes,
      force,
    });
    if ("error" in res) {
      opts.notify(opts.text.saveError(res.error), "error");
      return false;
    }
    if ("conflict" in res) {
      const choice = await opts.askConflict(res.conflict);
      if (choice === "overwrite") return write(true);
      if (choice === "reload") {
        discard();
        await load();
      }
      return false;
    }
    // Anything typed while saving stays unsaved.
    for (const x of sent) {
      const map = edits.get(x.sheet);
      if (map?.get(`${x.r}:${x.c}`) === x.value) map.delete(`${x.r}:${x.c}`);
    }
    widthsChanged = false;
    const { scrollLeft, scrollTop } = body;
    open(res);
    // A redraw would drop an edit in progress.
    if (mode === "idle") {
      render();
      body.scrollTo(scrollLeft, scrollTop);
    }
    syncDirty();
    opts.notify(opts.text.saved, "ok");
    return true;
  }

  function save(): Promise<boolean> {
    if (saving) return saving;
    commit();
    saving = write(false)
      .catch((err) => {
        opts.notify(opts.text.saveError(err instanceof Error ? err.message : String(err)), "error");
        return false;
      })
      .finally(() => (saving = null));
    return saving;
  }

  return {
    load,
    find: openFind,
    async reload() {
      commit();
      if (isDirty()) {
        if (!(await opts.askDiscard())) return;
        discard();
      }
      await load();
    },
    save,
    isDirty,
    async confirmClose() {
      commit();
      if (!isDirty()) return true;
      const choice = await opts.askClose();
      if (choice === "save") return (await save()) && !isDirty();
      if (choice !== "discard") return false;
      discard();
      return true;
    },
    getZoom: () => zoom,
    setZoom(next) {
      zoom = Math.round(Math.min(SHEET_ZOOM_MAX, Math.max(SHEET_ZOOM_MIN, next)) * 100) / 100;
      applyZoom();
      opts.onZoom(zoom);
    },
  };
}
