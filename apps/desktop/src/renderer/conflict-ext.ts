/**
 * CodeMirror extension for git merge conflicts: tints the two sides, labels
 * the markers, and puts an action bar above each conflict (Accept Current /
 * Incoming / Both, Compare, Resolve with AI), like Cursor and VS Code.
 */
import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { parseConflicts, resolvedLines, type ConflictChoice, type ConflictRegion } from "./conflict-marks.js";
import { t } from "./i18n.js";

export type ConflictAiPayload = {
  currentLabel: string;
  incomingLabel: string;
  current: string;
  incoming: string;
  before: string;
  after: string;
};

type Opts = {
  /** Ask for a merged block. Omit to hide the AI button. */
  resolveWithAI?: (p: ConflictAiPayload) => Promise<{ text: string } | { error: string }>;
  onError?: (message: string) => void;
};

/** Regions whose side-by-side compare panel is open, by their order in the file. */
const toggleCompare = StateEffect.define<number>();
const compareOpen = StateField.define<Set<number>>({
  create: () => new Set(),
  update(set, tr) {
    let next = set;
    for (const e of tr.effects) {
      if (e.is(toggleCompare)) {
        next = new Set(next);
        if (!next.delete(e.value)) next.add(e.value);
      }
    }
    // Resolving a conflict renumbers the rest: forget open panels rather than point at the wrong one.
    if (tr.docChanged && next.size) {
      const before = parseConflicts(tr.startState.doc.toString()).length;
      const after = parseConflicts(tr.state.doc.toString()).length;
      if (before !== after) next = new Set();
    }
    return next;
  },
});

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

class BarWidget extends WidgetType {
  constructor(
    readonly r: ConflictRegion,
    readonly index: number,
    readonly total: number,
    readonly open: boolean,
    readonly busy: boolean,
    readonly ai: boolean
  ) {
    super();
  }
  eq(o: BarWidget): boolean {
    return (
      o.r.start === this.r.start &&
      o.r.mid === this.r.mid &&
      o.r.end === this.r.end &&
      o.r.currentLabel === this.r.currentLabel &&
      o.r.incomingLabel === this.r.incomingLabel &&
      o.index === this.index &&
      o.total === this.total &&
      o.open === this.open &&
      o.busy === this.busy &&
      o.ai === this.ai
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const bar = el("div", "cm-cf-bar");
    bar.append(el("span", "cm-cf-count", `${this.index + 1} / ${this.total}`));
    const btn = (act: string, label: string, disabled = false): HTMLButtonElement => {
      const b = el("button", "cm-cf-btn", label);
      b.type = "button";
      b.dataset.act = act;
      b.disabled = disabled;
      return b;
    };
    bar.append(
      btn("current", t("cf.current")),
      btn("incoming", t("cf.incoming")),
      btn("both", t("cf.both")),
      btn("compare", t("cf.compare")),
      ...(this.ai ? [btn("ai", this.busy ? t("cf.aiBusy") : t("cf.ai"), this.busy)] : [])
    );
    bar.dataset.index = String(this.index);
    bar.addEventListener("mousedown", (e) => e.preventDefault());
    return bar;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class ComparePanel extends WidgetType {
  constructor(readonly r: ConflictRegion) {
    super();
  }
  eq(o: ComparePanel): boolean {
    return (
      o.r.current.join("\n") === this.r.current.join("\n") &&
      o.r.incoming.join("\n") === this.r.incoming.join("\n") &&
      o.r.currentLabel === this.r.currentLabel &&
      o.r.incomingLabel === this.r.incomingLabel
    );
  }
  toDOM(): HTMLElement {
    const wrap = el("div", "cm-cf-compare");
    const col = (cls: string, title: string, lines: string[]) => {
      const c = el("div", `cm-cf-col ${cls}`);
      c.append(el("div", "cm-cf-coltitle", title));
      c.append(el("pre", "cm-cf-code", lines.join("\n") || " "));
      return c;
    };
    wrap.append(
      col("cm-cf-col-current", `${t("cf.currentTag")} ${this.r.currentLabel}`.trim(), this.r.current),
      col("cm-cf-col-incoming", `${t("cf.incomingTag")} ${this.r.incomingLabel}`.trim(), this.r.incoming)
    );
    return wrap;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class TagWidget extends WidgetType {
  constructor(readonly text: string, readonly cls: string) {
    super();
  }
  eq(o: TagWidget): boolean {
    return o.text === this.text && o.cls === this.cls;
  }
  toDOM(): HTMLElement {
    return el("span", this.cls, this.text);
  }
}

const lineDeco = (cls: string) => Decoration.line({ class: cls });
const L = {
  startCurrent: lineDeco("cm-cf-line cm-cf-mark cm-cf-current-mark"),
  current: lineDeco("cm-cf-line cm-cf-current"),
  base: lineDeco("cm-cf-line cm-cf-base"),
  mid: lineDeco("cm-cf-line cm-cf-mark cm-cf-mid"),
  incoming: lineDeco("cm-cf-line cm-cf-incoming"),
  endIncoming: lineDeco("cm-cf-line cm-cf-mark cm-cf-incoming-mark"),
};

/** Lines either side of a conflict that the AI gets as context. */
const CONTEXT_LINES = 25;

function build(state: EditorState, opts: Opts, busy: number | null): DecorationSet {
  const doc = state.doc;
  const text = doc.toString();
  if (!text.includes("<<<<<<<")) return Decoration.none;
  const regions = parseConflicts(text);
  if (!regions.length) return Decoration.none;
  const open = state.field(compareOpen);
  const ranges: Range<Decoration>[] = [];
  const at = (i: number) => doc.line(i + 1);
  regions.forEach((r, idx) => {
    const sl = at(r.start);
    ranges.push(
      Decoration.widget({
        widget: new BarWidget(r, idx, regions.length, open.has(idx), busy === idx, !!opts.resolveWithAI),
        block: true,
        side: -1,
      }).range(sl.from)
    );
    for (let i = r.start; i <= r.end; i++) {
      const ln = at(i);
      let d = L.current;
      if (i === r.start) d = L.startCurrent;
      else if (i === r.end) d = L.endIncoming;
      else if (i === r.mid) d = L.mid;
      else if (r.base != null && i >= r.base && i < r.mid) d = L.base;
      else if (i > r.mid) d = L.incoming;
      ranges.push(d.range(ln.from));
    }
    ranges.push(
      Decoration.widget({ widget: new TagWidget(t("cf.currentTag"), "cm-cf-tag"), side: 1 }).range(sl.to),
      Decoration.widget({ widget: new TagWidget(t("cf.incomingTag"), "cm-cf-tag"), side: 1 }).range(at(r.end).to)
    );
    if (open.has(idx)) {
      ranges.push(Decoration.widget({ widget: new ComparePanel(r), block: true, side: 1 }).range(at(r.end).to));
    }
  });
  return Decoration.set(ranges, true);
}

export function conflictExtension(opts: Opts = {}): Extension {
  /** Region index currently waiting on the AI, or null. */
  let busyIndex: number | null = null;
  const refresh = StateEffect.define<null>();

  const field = StateField.define<DecorationSet>({
    create: (state) => build(state, opts, busyIndex),
    update(deco, tr) {
      const changed = tr.docChanged || tr.effects.some((e) => e.is(toggleCompare) || e.is(refresh));
      return changed ? build(tr.state, opts, busyIndex) : deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  function replace(view: EditorView, r: ConflictRegion, lines: string[]): void {
    const from = view.state.doc.line(r.start + 1).from;
    const to = view.state.doc.line(r.end + 1).to;
    const insert = lines.join(view.state.lineBreak);
    // An empty result removes the whole lines, including the trailing newline.
    const hasNext = r.end + 1 < view.state.doc.lines;
    view.dispatch({
      changes: lines.length ? { from, to, insert } : { from, to: hasNext ? to + 1 : to, insert: "" },
      selection: { anchor: from },
      userEvent: "input.resolve-conflict",
    });
  }

  const handlers = EditorView.domEventHandlers({
    click(e, view) {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>(".cm-cf-bar .cm-cf-btn");
      if (!b || b.disabled) return false;
      const idx = Number(b.closest<HTMLElement>(".cm-cf-bar")?.dataset.index);
      const regions = parseConflicts(view.state.doc.toString());
      const r = regions[idx];
      if (!r) return true;
      const act = b.dataset.act;
      if (act === "current" || act === "incoming" || act === "both") {
        replace(view, r, resolvedLines(r, act as ConflictChoice));
      } else if (act === "compare") {
        view.dispatch({ effects: toggleCompare.of(idx) });
      } else if (act === "ai" && opts.resolveWithAI) {
        const lines = view.state.doc.toString().split("\n");
        const payload: ConflictAiPayload = {
          currentLabel: r.currentLabel,
          incomingLabel: r.incomingLabel,
          current: r.current.join("\n"),
          incoming: r.incoming.join("\n"),
          before: lines.slice(Math.max(0, r.start - CONTEXT_LINES), r.start).join("\n"),
          after: lines.slice(r.end + 1, r.end + 1 + CONTEXT_LINES).join("\n"),
        };
        busyIndex = idx;
        view.dispatch({ effects: refresh.of(null) });
        void opts.resolveWithAI(payload).then((res) => {
          busyIndex = null;
          view.dispatch({ effects: refresh.of(null) });
          if ("error" in res) {
            opts.onError?.(res.error);
            return;
          }
          // The file may have changed while Claude was thinking: only apply if this conflict is unchanged.
          const now = parseConflicts(view.state.doc.toString())[idx];
          if (!now || now.current.join("\n") !== r.current.join("\n") || now.incoming.join("\n") !== r.incoming.join("\n")) return;
          replace(view, now, res.text.split(/\r?\n/));
        });
      }
      return true;
    },
  });

  return [compareOpen, field, handlers];
}

/** Move the cursor to the next / previous conflict. Returns false when there is none. */
export function gotoConflict(view: EditorView, dir: 1 | -1): boolean {
  const regions = parseConflicts(view.state.doc.toString());
  if (!regions.length) return false;
  const cur = view.state.doc.lineAt(view.state.selection.main.head).number - 1;
  let target: ConflictRegion | undefined;
  if (dir === 1) target = regions.find((r) => r.start > cur) ?? regions[0];
  else target = [...regions].reverse().find((r) => r.start < cur) ?? regions[regions.length - 1];
  const pos = view.state.doc.line(target.start + 1).from;
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
  return true;
}

export const conflictTheme = EditorView.theme(
  {
    ".cm-cf-current-mark, .cm-cf-current": { backgroundColor: "rgba(64, 120, 192, 0.22)" },
    ".cm-cf-current-mark": { backgroundColor: "rgba(64, 120, 192, 0.38)" },
    ".cm-cf-incoming, .cm-cf-incoming-mark": { backgroundColor: "rgba(64, 160, 100, 0.20)" },
    ".cm-cf-incoming-mark": { backgroundColor: "rgba(64, 160, 100, 0.36)" },
    ".cm-cf-base": { backgroundColor: "rgba(150, 150, 150, 0.16)" },
    ".cm-cf-mid": { backgroundColor: "rgba(150, 150, 150, 0.22)" },
    ".cm-cf-mark": { fontWeight: "600" },
    ".cm-cf-tag": { marginLeft: "12px", opacity: "0.65", fontStyle: "italic", fontWeight: "400" },
    ".cm-cf-bar": {
      display: "flex",
      alignItems: "center",
      gap: "2px",
      padding: "3px 8px 3px 10px",
      fontFamily: "var(--font, system-ui)",
      fontSize: "11.5px",
      color: "var(--text-3)",
      userSelect: "none",
    },
    ".cm-cf-count": { marginRight: "8px", fontVariantNumeric: "tabular-nums" },
    ".cm-cf-btn": {
      all: "unset",
      cursor: "pointer",
      padding: "1px 7px",
      borderRadius: "4px",
      color: "var(--text-2)",
    },
    ".cm-cf-btn:hover": { backgroundColor: "rgba(255,255,255,0.08)", color: "var(--text)" },
    ".cm-cf-btn[disabled]": { opacity: "0.5", cursor: "progress" },
    ".cm-cf-btn + .cm-cf-btn::before": { content: '"|"', marginRight: "9px", marginLeft: "-2px", color: "var(--text-3)", opacity: "0.5" },
    ".cm-cf-compare": {
      display: "grid",
      gridTemplateColumns: "1fr 1fr",
      gap: "1px",
      margin: "2px 0",
      borderTop: "1px solid var(--line)",
      borderBottom: "1px solid var(--line)",
      background: "var(--line)",
    },
    ".cm-cf-col": { background: "var(--term)", minWidth: "0" },
    ".cm-cf-col-current": { boxShadow: "inset 2px 0 0 rgba(64, 120, 192, 0.9)" },
    ".cm-cf-col-incoming": { boxShadow: "inset 2px 0 0 rgba(64, 160, 100, 0.9)" },
    ".cm-cf-coltitle": { padding: "3px 10px", fontSize: "11px", color: "var(--text-3)" },
    ".cm-cf-code": {
      margin: "0",
      padding: "0 10px 6px",
      fontFamily: "var(--mono)",
      whiteSpace: "pre-wrap",
      wordBreak: "break-word",
    },
  },
  { dark: true }
);
