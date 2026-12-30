import { basicSetup } from "codemirror";
import { EditorState, Compartment, Prec, type Extension } from "@codemirror/state";
import {
  EditorView,
  keymap,
  placeholder as cmPlaceholder,
  runScopeHandlers,
  type Panel,
} from "@codemirror/view";
import {
  indentLess,
  indentMore,
  indentWithTab,
  toggleComment,
} from "@codemirror/commands";
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  search,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import { oneDarkTheme } from "@codemirror/theme-one-dark";
import {
  HighlightStyle,
  indentUnit,
  LanguageDescription,
  StreamLanguage,
  syntaxHighlighting,
  type StreamParser,
} from "@codemirror/language";
import { tags as t_ } from "@lezer/highlight";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { languages } from "@codemirror/language-data";
import { fallbackParser } from "./editor-languages.js";
import { icons } from "./icons.js";
import { renderMarkdown } from "./markdown.js";
import { t } from "./i18n.js";
import { fileIconSvg } from "./file-icons.js";
import { showToast } from "./toast.js";
import { conflictExtension, conflictTheme, gotoConflict, type ConflictAiPayload } from "./conflict-ext.js";
import { hasConflictMarkers } from "./conflict-marks.js";
import { askFsChoice, openFsMenu } from "./files-tree.js";
import { ENCODING_CHOICES, encodingLabel } from "./editor-encodings.js";
import type { EditorReadResult, EditorWriteOptions, EditorWriteResult } from "../shared/editor-file";

export type EditorScope = "local" | "remote";

export type EditorDoc = {
  id: string;
  scope: EditorScope;
  tabId?: string;
  path: string;
  name: string;
  kind: "text" | "image";
  content: string;
  original: string;
  dataUrl?: string;
  mime?: string;
  dirty: boolean;
  readonly?: boolean;
  /** Text docs: how the file is encoded, and which bytes it was last read/saved as. */
  encoding?: string;
  bom?: boolean;
  version?: string;
  /** The encoding the user picked in "reopen with encoding". */
  pickedEncoding?: string;
};

type TextRead = Extract<EditorReadResult, { kind: "text" }>;

function basename(p: string): string {
  const parts = p.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || p;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const languageCache = new Map<string, Extension>();

function shebangParser(firstLine: string): StreamParser<unknown> | null {
  if (!firstLine.startsWith("#!")) return null;
  return /\b(ba|z|da|k)?sh\b/.test(firstLine) ? shell : null;
}

async function languageForPath(filePath: string, firstLine = ""): Promise<Extension> {
  const name = basename(filePath);
  const cacheKey = shebangParser(firstLine) && !name.includes(".") ? `${name}#!` : name;
  const cached = languageCache.get(cacheKey);
  if (cached) return cached;
  const desc = LanguageDescription.matchFilename(languages, name);
  let result: Extension = [];
  if (desc) {
    try {
      result = await desc.load();
    } catch {
      result = [];
    }
  } else {
    const parser =
      fallbackParser(name) ?? (name.includes(".") ? null : shebangParser(firstLine));
    if (parser) result = StreamLanguage.define(parser);
  }
  languageCache.set(cacheKey, result);
  return result;
}

export function inferIndent(content: string): { useTabs?: boolean; tabWidth?: number } {
  let tabs = 0;
  let spaces = 0;
  const widths = new Map<number, number>();
  let prev = 0;
  for (const line of content.split("\n", 2000)) {
    if (!line.trim()) continue;
    if (line[0] === "\t") {
      tabs++;
      continue;
    }
    const lead = /^ */.exec(line)![0].length;
    if (lead > 0) {
      spaces++;
      const d = Math.abs(lead - prev);
      if (d >= 2 && d <= 8) widths.set(d, (widths.get(d) ?? 0) + 1);
    }
    prev = lead;
  }
  if (tabs + spaces < 3) return {};
  if (tabs > spaces) return { useTabs: true };
  let best = 0;
  let bestN = 0;
  for (const [w, n] of widths) {
    if (n > bestN || (n === bestN && w < best)) {
      best = w;
      bestN = n;
    }
  }
  return best ? { useTabs: false, tabWidth: best } : { useTabs: false };
}

// VS Code Dark+ 계열 색상.
const driftHighlightStyle = HighlightStyle.define([
  { tag: [t_.keyword, t_.controlKeyword, t_.moduleKeyword], color: "#c586c0" },
  { tag: [t_.definitionKeyword, t_.modifier, t_.operatorKeyword, t_.self, t_.bool, t_.null], color: "#569cd6" },
  { tag: [t_.string, t_.special(t_.string)], color: "#ce9178" },
  { tag: [t_.regexp, t_.escape], color: "#d16969" },
  { tag: [t_.number, t_.atom], color: "#b5cea8" },
  { tag: [t_.comment, t_.lineComment, t_.blockComment], color: "#6a9955", fontStyle: "italic" },
  { tag: [t_.function(t_.variableName), t_.function(t_.propertyName), t_.macroName], color: "#dcdcaa" },
  { tag: [t_.variableName, t_.name], color: "#9cdcfe" },
  { tag: [t_.propertyName, t_.attributeName], color: "#9cdcfe" },
  { tag: [t_.definition(t_.variableName), t_.definition(t_.propertyName)], color: "#4fc1ff" },
  { tag: [t_.typeName, t_.className, t_.namespace], color: "#4ec9b0" },
  { tag: [t_.tagName, t_.angleBracket], color: "#569cd6" },
  { tag: [t_.operator, t_.punctuation, t_.separator, t_.bracket], color: "#d4d4d4" },
  { tag: [t_.meta, t_.processingInstruction, t_.documentMeta], color: "#c586c0" },
  { tag: [t_.link, t_.url], color: "#569cd6", textDecoration: "underline" },
  { tag: t_.heading, color: "#569cd6", fontWeight: "bold" },
  { tag: t_.emphasis, fontStyle: "italic" },
  { tag: t_.strong, fontWeight: "bold" },
  { tag: t_.invalid, color: "#f44747" },
]);

const driftEditorTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      fontSize: "13px",
      backgroundColor: "var(--term)",
    },
    ".cm-scroller": {
      fontFamily: "var(--mono)",
      lineHeight: "1.55",
      overflow: "auto",
    },
    ".cm-content": {
      caretColor: "var(--text)",
      paddingTop: "8px",
      paddingBottom: "24px",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--accent)",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
      {
        backgroundColor: "rgba(79, 143, 202, 0.35)",
      },
    ".cm-activeLine": {
      backgroundColor: "rgba(255, 255, 255, 0.035)",
    },
    ".cm-gutters": {
      backgroundColor: "var(--term)",
      color: "var(--text-3)",
      border: "none",
      borderRight: "1px solid var(--line)",
      minWidth: "44px",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 10px 0 8px",
      minWidth: "2.4em",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "rgba(255, 255, 255, 0.04)",
      color: "var(--text-2)",
    },
    ".cm-foldPlaceholder": {
      backgroundColor: "var(--elevated)",
      border: "none",
      color: "var(--text-2)",
    },
    ".cm-tooltip": {
      backgroundColor: "var(--elevated)",
      border: "1px solid var(--line-strong)",
      color: "var(--text)",
    },
    ".cm-panels": {
      backgroundColor: "transparent",
      color: "var(--text)",
      border: "none",
    },
    ".cm-panels.cm-panels-top": {
      border: "none",
    },
    ".cm-searchMatch": {
      backgroundColor: "rgba(212, 163, 90, 0.35)",
    },
    ".cm-searchMatch.cm-searchMatch-selected": {
      backgroundColor: "rgba(79, 143, 202, 0.55)",
    },
    ".cm-matchingBracket, .cm-nonmatchingBracket": {
      backgroundColor: "rgba(79, 143, 202, 0.22)",
      outline: "1px solid rgba(79, 143, 202, 0.45)",
    },
  },
  { dark: true }
);

function createSimpleSearchPanel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-simple-find";
  dom.innerHTML = `
    <span class="cm-simple-find-ico" aria-hidden="true">${icons.search(14)}</span>
    <input class="cm-simple-find-input" type="text" placeholder="${t("editor.find")}" main-field="true" autocomplete="off" spellcheck="false" />
    <div class="cm-simple-find-actions">
      <button type="button" class="cm-simple-find-btn" data-find="prev" title="${t("editor.findPrev")}" aria-label="${t("editor.findPrev")}">${icons.chevronUp(14)}</button>
      <button type="button" class="cm-simple-find-btn" data-find="next" title="${t("editor.findNext")}" aria-label="${t("editor.findNext")}">${icons.chevronDown(14)}</button>
      <button type="button" class="cm-simple-find-btn" data-find="close" title="${t("editor.findClose")}" aria-label="${t("editor.findClose")}">${icons.close(14)}</button>
    </div>
  `;
  const input = dom.querySelector(".cm-simple-find-input") as HTMLInputElement;
  let query = getSearchQuery(view.state);

  function commitQuery(): void {
    const next = new SearchQuery({
      search: input.value,
      caseSensitive: false,
      literal: true,
    });
    if (next.eq(query)) return;
    query = next;
    // Only update highlights — do not findNext here (it steals input focus).
    view.dispatch({ effects: setSearchQuery.of(next) });
  }

  input.value = query.search;
  input.addEventListener("input", () => commitQuery());

  dom.addEventListener("keydown", (e) => {
    if (runScopeHandlers(view, e, "search-panel")) {
      e.preventDefault();
      return;
    }
    if (e.key === "Enter" && e.target === input) {
      e.preventDefault();
      commitQuery();
      if (e.shiftKey) findPrevious(view);
      else findNext(view);
      // Keep typing focus in the find field.
      requestAnimationFrame(() => input.focus());
    }
  });

  dom.addEventListener("mousedown", (e) => {
    // Keep editor from taking focus when clicking find chrome.
    if (e.target !== input) e.preventDefault();
  });

  dom.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest(
      "[data-find]"
    ) as HTMLElement | null;
    const action = btn?.dataset.find;
    if (!action) return;
    e.preventDefault();
    if (action === "prev") {
      findPrevious(view);
      input.focus();
    } else if (action === "next") {
      findNext(view);
      input.focus();
    } else if (action === "close") {
      closeSearchPanel(view);
      view.focus();
    }
  });

  return {
    dom,
    top: true,
    mount() {
      input.focus();
      input.select();
    },
    update(update) {
      for (const tr of update.transactions) {
        for (const effect of tr.effects) {
          if (effect.is(setSearchQuery) && !effect.value.eq(query)) {
            query = effect.value;
            if (document.activeElement !== input) {
              input.value = query.search;
            }
          }
        }
      }
    },
  };
}

let docSeq = 0;

export function createEditorPane(opts: {
  root: HTMLElement;
  /** 열린 .md 를 수신함으로 보내기 (에디터 상단 버튼·⌘⇧I) */
  onSendToInbox?: (doc: { path: string; dirty: boolean }) => void;
  readLocal: (path: string, encoding?: string) => Promise<EditorReadResult>;
  indentConfig?: (path: string) => Promise<{ useTabs?: boolean; tabWidth?: number }>;
  writeLocal: (path: string, content: string, opts: EditorWriteOptions) => Promise<EditorWriteResult>;
  readRemote: (tabId: string, path: string, encoding?: string) => Promise<EditorReadResult>;
  writeRemote: (
    tabId: string,
    path: string,
    content: string,
    opts: EditorWriteOptions
  ) => Promise<EditorWriteResult>;
  /** Names of the documents with unsaved changes, whenever that list changes. */
  onDirtyChange?: (names: string[]) => void;
  onVisibilityChange?: (open: boolean) => void;
  /** 보고 있는 문서가 바뀔 때(탭 전환·새로 열기). */
  onActivate?: (doc: { path: string; scope: EditorScope; tabId?: string }) => void;
  /** Pin the active file onto the board as a sticky artifact card. */
  onPinToBoard?: (info: {
    path: string;
    scope: EditorScope;
    tabId?: string;
  }) => void;
  /** Ask Claude to merge one conflict block of a local file. */
  onResolveConflictAI?: (
    path: string,
    payload: ConflictAiPayload
  ) => Promise<{ text: string } | { error: string }>;
}): {
  openLocal: (
    path: string,
    loc?: { line?: number; column?: number; length?: number }
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  openRemote: (
    tabId: string,
    path: string,
    loc?: { line?: number; column?: number; length?: number }
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  isOpen: () => boolean;
  isFocused: () => boolean;
  getActivePath: () => string | null;
  getActiveDoc: () => { path: string; scope: EditorScope; tabId?: string } | null;
  getActiveLocalMd: () => { path: string; dirty: boolean } | null;
  listOpenPaths: () => { path: string; name: string }[];
  closeActive: () => Promise<boolean>;
  saveActive: () => Promise<boolean>;
  find: () => boolean;
  toggleComment: () => boolean;
} {
  const root = opts.root;
  root.innerHTML = `
    <div class="editor-tabs" id="editor-tabs"></div>
    <div class="editor-toolbar">
      <div class="editor-path" id="editor-path"></div>
      <div class="editor-actions">
        <button type="button" class="ghost hidden" id="btn-editor-inbox" title="수신함으로 보내기 (⌘⇧I)" aria-label="수신함으로 보내기">${icons.paperPlane(14)}<span>수신함으로 보내기</span></button>
        <button type="button" class="ghost hidden" id="btn-editor-preview" aria-pressed="true" title="${t("editor.preview")} (⌘⇧V)" aria-label="${t("editor.preview")}">${icons.eye(14)}<span>${t("editor.preview")}</span></button>
        <button type="button" class="ghost" id="btn-editor-pin" data-i18n-title="editor.pinBoard" title="${t("editor.pinBoard")}" aria-label="${t("editor.pinBoard")}">${icons.pin(14)}<span data-i18n="editor.pinBoard">${t("editor.pinBoard")}</span></button>
        <button type="button" class="ghost" id="btn-editor-save" title="Save">${icons.save(14)}<span data-i18n="editor.save">${t("editor.save")}</span></button>
        <button type="button" class="ghost" id="btn-editor-close" title="Close">${icons.close(14)}</button>
      </div>
    </div>
    <div class="editor-main" id="editor-main">
      <div class="editor-body" id="editor-body"></div>
      <div class="editor-preview msg-body md hidden" id="editor-preview"></div>
    </div>
    <div class="editor-image hidden" id="editor-image">
      <img id="editor-image-el" alt="" />
    </div>
    <div class="editor-status" id="editor-status"></div>
  `;

  const tabsEl = root.querySelector("#editor-tabs") as HTMLElement;
  const pathEl = root.querySelector("#editor-path") as HTMLElement;
  const bodyEl = root.querySelector("#editor-body") as HTMLElement;
  const mainEl = root.querySelector("#editor-main") as HTMLElement;
  const previewEl = root.querySelector("#editor-preview") as HTMLElement;
  const previewBtn = root.querySelector("#btn-editor-preview") as HTMLButtonElement;
  const imageWrap = root.querySelector("#editor-image") as HTMLElement;
  const imageEl = root.querySelector("#editor-image-el") as HTMLImageElement;
  const statusEl = root.querySelector("#editor-status") as HTMLElement;
  const pinBtn = root.querySelector("#btn-editor-pin") as HTMLButtonElement;
  const inboxBtn = root.querySelector("#btn-editor-inbox") as HTMLButtonElement;
  inboxBtn.addEventListener("click", () => {
    const doc = activeDoc();
    if (doc && opts.onSendToInbox) opts.onSendToInbox({ path: doc.path, dirty: doc.dirty });
  });
  const saveBtn = root.querySelector("#btn-editor-save") as HTMLButtonElement;
  const closeBtn = root.querySelector("#btn-editor-close") as HTMLButtonElement;

  const docs: EditorDoc[] = [];
  let activeId: string | null = null;
  let langLoadToken = 0;

  const languageCompartment = new Compartment();
  const readOnlyCompartment = new Compartment();
  const wrapCompartment = new Compartment();
  const indentCompartment = new Compartment();
  const WRAP_KEY = "drift.editor.wrap";
  let wrapOn = true;
  try {
    wrapOn = localStorage.getItem(WRAP_KEY) !== "0";
  } catch {
    /* ignore */
  }

  // Markdown files get a rendered preview next to the source.
  const PREVIEW_KEY = "drift.editor.mdPreview";
  let previewOn = true;
  try {
    previewOn = localStorage.getItem(PREVIEW_KEY) !== "0";
  } catch {
    /* ignore */
  }
  let previewTimer: number | undefined;
  let syncingScroll = false;

  function isMarkdownDoc(doc: EditorDoc | null): boolean {
    return !!doc && doc.kind === "text" && /\.(md|markdown|mdx)$/i.test(doc.path);
  }

  function renderPreview(): void {
    const doc = activeDoc();
    if (!isMarkdownDoc(doc) || !previewOn) return;
    // YAML front matter would render as a rule plus a stray heading; show it as code.
    const src = view.state.doc
      .toString()
      .replace(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/, "```yaml\n$1\n```\n");
    previewEl.innerHTML = renderMarkdown(src);
  }

  function schedulePreview(): void {
    window.clearTimeout(previewTimer);
    previewTimer = window.setTimeout(renderPreview, 120);
  }

  function syncPreviewChrome(): void {
    const isMd = isMarkdownDoc(activeDoc());
    const show = isMd && previewOn;
    previewBtn.classList.toggle("hidden", !isMd);
    previewBtn.setAttribute("aria-pressed", previewOn ? "true" : "false");
    previewBtn.classList.toggle("is-on", previewOn);
    const was = !previewEl.classList.contains("hidden");
    previewEl.classList.toggle("hidden", !show);
    mainEl.classList.toggle("has-preview", show);
    if (show && !was) renderPreview();
  }

  function togglePreview(): boolean {
    if (!isMarkdownDoc(activeDoc())) return false;
    previewOn = !previewOn;
    try {
      localStorage.setItem(PREVIEW_KEY, previewOn ? "1" : "0");
    } catch {
      /* ignore */
    }
    syncPreviewChrome();
    return true;
  }
  previewBtn.addEventListener("click", () => togglePreview());

  function activeDoc(): EditorDoc | null {
    return docs.find((d) => d.id === activeId) ?? null;
  }

  function setOpen(open: boolean): void {
    root.classList.toggle("hidden", !open);
    opts.onVisibilityChange?.(open);
  }

  function mapError(code: string): string {
    if (code === "binary") return t("editor.binary");
    if (code === "too_large") return t("editor.tooLarge");
    return code || t("editor.loadFail");
  }

  function cursorLabel(): string {
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    const col = head - line.from + 1;
    return t("editor.cursor", {
      line: String(line.number),
      col: String(col),
    });
  }

  function showMode(mode: "text" | "image" | "none"): void {
    mainEl.classList.toggle("hidden", mode !== "text");
    imageWrap.classList.toggle("hidden", mode !== "image");
    saveBtn.classList.toggle("hidden", mode === "image");
  }

  function syncChrome(): void {
    const doc = activeDoc();
    syncPreviewChrome();
    // 내 PC 의 .md 만 수신함으로 보낼 수 있다
    inboxBtn.classList.toggle("hidden", !opts.onSendToInbox || !doc || doc.scope !== "local" || doc.kind !== "text" || !/\.md$/i.test(doc.path));
    if (!doc) {
      pathEl.textContent = "";
      pathEl.title = "";
      statusEl.textContent = "";
      statusEl.classList.remove("dirty");
      saveBtn.disabled = true;
      showMode("none");
      return;
    }
    pathEl.textContent = doc.path;
    pathEl.title = doc.path;
    if (doc.kind === "image") {
      saveBtn.disabled = true;
      const w = imageEl.naturalWidth || 0;
      const h = imageEl.naturalHeight || 0;
      const sizeLabel =
        w > 0 && h > 0
          ? t("editor.imageSize", { width: String(w), height: String(h) })
          : t("editor.imagePreview");
      statusEl.textContent = sizeLabel;
      statusEl.classList.remove("dirty");
      return;
    }
    saveBtn.disabled = !doc.dirty || !!doc.readonly;
    const stateLabel = doc.dirty ? t("editor.dirty") : t("editor.saved");
    statusEl.textContent = `${stateLabel}  ·  ${cursorLabel()}`;
    statusEl.classList.toggle("dirty", doc.dirty);
    // Plain UTF-8 needs no label, unless the user picked it over what was detected.
    if (doc.encoding && (doc.encoding !== "utf8" || doc.bom || doc.pickedEncoding)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "editor-encoding";
      btn.textContent = encodingLabel(doc.encoding, !!doc.bom);
      statusEl.append(btn);
    }
  }

  statusEl.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest(".editor-encoding") as HTMLElement | null;
    const doc = activeDoc();
    if (!btn || !doc) return;
    e.stopPropagation();
    openFsMenu(
      btn,
      ENCODING_CHOICES.map(({ id, label }) => ({ label, run: () => void reopenAs(doc, id) }))
    );
  });

  function renderTabs(): void {
    tabsEl.innerHTML = docs
      .map((d) => {
        const active = d.id === activeId ? " active" : "";
        const dirty = d.dirty ? " dirty" : "";
        return `<button type="button" class="editor-tab${active}${dirty}" data-id="${escapeHtml(d.id)}" title="${escapeHtml(d.path)}"><span class="editor-tab-ico">${fileIconSvg(d.name, 14)}</span><span class="editor-tab-name">${escapeHtml(d.name)}${d.dirty ? " •" : ""}</span><span class="editor-tab-close" data-close="${escapeHtml(d.id)}" aria-label="Close">${icons.close(12)}</span></button>`;
      })
      .join("");
    const names = docs.filter((d) => d.dirty).map((d) => d.name);
    if (names.join("\0") !== reportedDirty) {
      reportedDirty = names.join("\0");
      opts.onDirtyChange?.(names);
    }
  }

  function persistActiveFromView(): void {
    const doc = activeDoc();
    if (!doc || doc.kind !== "text" || doc.id !== shownId) return;
    doc.content = view.state.sliceDoc();
    doc.dirty = doc.content !== doc.original;
  }

  // Project settings (.prettierrc → .editorconfig) win; otherwise guess from the content.
  async function applyIndent(doc: EditorDoc): Promise<void> {
    let cfg: { useTabs?: boolean; tabWidth?: number } = {};
    if (doc.scope === "local" && opts.indentConfig) {
      try {
        cfg = (await opts.indentConfig(doc.path)) ?? {};
      } catch {
        cfg = {};
      }
    }
    if (cfg.useTabs === undefined || cfg.tabWidth === undefined) {
      const guess = inferIndent(doc.content);
      if (cfg.useTabs === undefined && guess.useTabs !== undefined) cfg.useTabs = guess.useTabs;
      if (cfg.tabWidth === undefined && guess.tabWidth !== undefined) cfg.tabWidth = guess.tabWidth;
    }
    if (activeDoc() !== doc) return;
    const width = cfg.tabWidth ?? 2;
    view.dispatch({
      effects: indentCompartment.reconfigure([
        EditorState.tabSize.of(width),
        indentUnit.of(cfg.useTabs ? "\t" : " ".repeat(width)),
      ]),
    });
  }

  async function applyLanguage(path: string): Promise<void> {
    const token = ++langLoadToken;
    const lang = await languageForPath(path, view.state.doc.line(1).text);
    if (token !== langLoadToken) return;
    view.dispatch({
      effects: languageCompartment.reconfigure(lang),
    });
  }

  /** A fresh state = a fresh undo history; each file keeps its own. */
  function freshState(text: string): EditorState {
    // A CRLF file stays CRLF (and is not "changed" just by being opened).
    const crlf = text.includes("\r\n") && !/(^|[^\r])\n/.test(text);
    return EditorState.create({
      doc: text,
      extensions: crlf ? [EditorState.lineSeparator.of("\r\n"), extensions] : extensions,
    });
  }

  /** Park the state of the doc the view is showing, then swap `doc`'s in. */
  function showState(doc: EditorDoc | null): void {
    if (shownId && docs.some((d) => d.id === shownId)) states.set(shownId, view.state);
    shownId = doc?.id ?? null;
    const saved = doc ? states.get(doc.id) : undefined;
    const reuse = !!saved && saved.sliceDoc() === doc!.content;
    view.setState(reuse ? saved : freshState(doc?.content ?? ""));
    view.dispatch({
      effects: [
        readOnlyCompartment.reconfigure(EditorState.readOnly.of(!doc || !!doc.readonly)),
        wrapCompartment.reconfigure(wrapOn ? EditorView.lineWrapping : []),
      ],
    });
    if (reuse) view.dispatch({ scrollIntoView: true });
  }

  async function loadDocIntoView(doc: EditorDoc | null): Promise<void> {
    // A language still loading for the previous file must not land on this one.
    langLoadToken++;
    if (!doc) {
      imageEl.removeAttribute("src");
      showMode("none");
      showState(null);
      return;
    }
    if (doc.kind === "image") {
      showMode("image");
      imageEl.alt = doc.name;
      imageEl.onload = () => syncChrome();
      imageEl.onerror = () => {
        statusEl.textContent = t("editor.imageFail");
      };
      imageEl.src = doc.dataUrl || "";
      return;
    }
    showMode("text");
    imageEl.removeAttribute("src");
    showState(doc);
    await applyLanguage(doc.path);
    await applyIndent(doc);
    syncPreviewChrome();
    renderPreview();
    previewEl.scrollTop = 0;
    view.focus();
  }

  function readDoc(doc: EditorDoc): Promise<EditorReadResult> {
    return doc.scope === "local"
      ? opts.readLocal(doc.path, doc.pickedEncoding)
      : opts.readRemote(doc.tabId!, doc.path, doc.pickedEncoding);
  }

  function applyRead(doc: EditorDoc, read: TextRead): void {
    doc.content = read.content;
    doc.original = read.content;
    doc.dirty = false;
    doc.version = read.version;
    doc.encoding = read.encoding;
    doc.bom = read.bom;
    if (read.lossy && !doc.readonly) showToast(t("editor.lossy"), "error");
    doc.readonly = read.lossy;
  }

  /** Put what was just read on screen, keeping the cursor and scroll position. */
  async function replaceDoc(doc: EditorDoc, read: TextRead): Promise<void> {
    applyRead(doc, read);
    states.delete(doc.id);
    renderTabs();
    if (activeDoc() !== doc) return;
    const { anchor } = view.state.selection.main;
    const top = view.scrollDOM.scrollTop;
    shownId = null;
    await loadDocIntoView(doc);
    if (activeDoc() !== doc) return;
    view.dispatch({ selection: { anchor: Math.min(anchor, view.state.doc.length) } });
    view.scrollDOM.scrollTop = top;
    syncChrome();
  }

  /** Pick up edits made outside (agents, git). Unsaved work is never replaced. */
  async function refreshFromDisk(doc: EditorDoc): Promise<void> {
    if (doc.kind !== "text" || doc.dirty) return;
    const before = doc.version;
    let result: EditorReadResult;
    try {
      result = await readDoc(doc);
    } catch {
      return;
    }
    if ("error" in result || result.kind !== "text") return;
    // Typed, saved or closed while reading: what we read is stale.
    if (doc.dirty || doc.version !== before || !docs.includes(doc)) return;
    if (result.version === before) return;
    await replaceDoc(doc, result);
  }

  /** Read the file again, dropping what is in the editor. */
  async function reloadDoc(doc: EditorDoc, encoding = doc.pickedEncoding): Promise<void> {
    const previous = doc.pickedEncoding;
    doc.pickedEncoding = encoding;
    const result = await readDoc(doc);
    if ("error" in result || result.kind !== "text") {
      doc.pickedEncoding = previous;
      showToast("error" in result ? mapError(result.error) : t("editor.loadFail"), "error");
      return;
    }
    if (docs.includes(doc)) await replaceDoc(doc, result);
  }

  async function reopenAs(doc: EditorDoc, encoding: string): Promise<void> {
    if (activeDoc() === doc) persistActiveFromView();
    if (doc.dirty) {
      const choice = await askFsChoice({
        title: t("editor.discardReopen", { name: doc.name }),
        body: "",
        actions: [
          { value: "cancel", label: t("files.dialogCancel") },
          { value: "reload", label: t("editor.reload"), kind: "danger" },
        ],
        dismiss: "cancel",
        focus: "cancel",
      });
      if (choice !== "reload") return;
    }
    await reloadDoc(doc, encoding);
  }

  async function renderActive(): Promise<void> {
    const doc = activeDoc();
    if (!doc) {
      await loadDocIntoView(null);
      syncChrome();
      renderTabs();
      setOpen(false);
      return;
    }
    setOpen(true);
    await loadDocIntoView(doc);
    syncChrome();
    renderTabs();
  }

  async function activate(id: string, reread = true): Promise<void> {
    if (activeId && activeId !== id) persistActiveFromView();
    activeId = id;
    await renderActive();
    const shown = activeDoc();
    if (reread && shown) await refreshFromDisk(shown);
    const d = activeDoc();
    if (d) opts.onActivate?.({ path: d.path, scope: d.scope, tabId: d.tabId });
  }

  async function closeDoc(id: string): Promise<void> {
    if (activeId === id) persistActiveFromView();
    const idx = docs.findIndex((d) => d.id === id);
    if (idx < 0) return;
    const doc = docs[idx]!;
    if (doc.dirty) {
      const ok = window.confirm(`${doc.name}\n\n${t("editor.dirty")}`);
      if (!ok) return;
    }
    docs.splice(idx, 1);
    states.delete(id);
    if (activeId === id) {
      activeId = docs[idx]?.id ?? docs[idx - 1]?.id ?? null;
    }
    await renderActive();
    const next = activeDoc();
    if (next) await refreshFromDisk(next);
  }

  /** A second ⌘S while one is saving (or asking) would read as an outside change. */
  const saving = new Set<string>();

  async function saveActive(): Promise<boolean> {
    const doc = activeDoc();
    if (!doc || doc.readonly || doc.kind !== "text") return false;
    persistActiveFromView();
    if (!doc.dirty) return true;
    if (saving.has(doc.id)) return false;
    saving.add(doc.id);
    try {
      return await writeDoc(doc);
    } finally {
      saving.delete(doc.id);
    }
  }

  async function writeDoc(doc: EditorDoc, force = false): Promise<boolean> {
    const content = doc.content;
    const writeOpts = { encoding: doc.encoding, bom: doc.bom, version: doc.version, force };
    const result =
      doc.scope === "local"
        ? await opts.writeLocal(doc.path, content, writeOpts)
        : await opts.writeRemote(doc.tabId!, doc.path, content, writeOpts);
    if ("error" in result) {
      showToast(mapError(result.error) || t("editor.saveFail"), "error");
      return false;
    }
    if ("conflict" in result) {
      const changed = result.conflict === "changed";
      const choice = await askFsChoice({
        title: t(changed ? "editor.conflictChanged" : "editor.conflictDeleted", { name: doc.name }),
        body: doc.path,
        actions: [
          { value: "cancel", label: t("files.dialogCancel") },
          ...(changed ? [{ value: "reload" as const, label: t("editor.reload") }] : []),
          {
            value: "overwrite" as const,
            label: t(changed ? "editor.overwrite" : "editor.save"),
            kind: changed ? ("danger" as const) : ("primary" as const),
          },
        ],
        dismiss: "cancel",
        focus: "cancel",
      });
      if (!docs.includes(doc)) return false;
      if (choice === "reload") await reloadDoc(doc);
      return choice === "overwrite" ? writeDoc(doc, true) : false;
    }
    // Typing during a slow save stays in doc.content and stays dirty.
    doc.original = content;
    doc.version = result.version;
    doc.dirty = doc.content !== content;
    syncChrome();
    renderTabs();
    showToast(t("editor.saved"), "ok");
    return true;
  }

  function openFind(): boolean {
    if (!activeDoc() || activeDoc()?.kind !== "text") return false;
    if (!view.hasFocus) view.focus();
    return openSearchPanel(view);
  }

  function jumpToLocation(line?: number, column?: number, length?: number): void {
    if (line == null || line < 1) return;
    const doc = view.state.doc;
    if (doc.lines < 1) return;
    const ln = Math.min(line, doc.lines);
    const lineObj = doc.line(ln);
    const col =
      column != null && column > 0
        ? Math.min(column, lineObj.length + 1)
        : 1;
    const pos = lineObj.from + (col - 1);
    const end = length && length > 0 ? Math.min(pos + length, lineObj.to) : pos;
    view.dispatch({
      selection: { anchor: pos, head: end },
      scrollIntoView: true,
    });
    view.focus();
  }

  async function openDoc(input: {
    scope: EditorScope;
    tabId?: string;
    path: string;
    line?: number;
    column?: number;
    length?: number;
  }): Promise<{ ok: true } | { ok: false; error: string }> {
    if (activeId) persistActiveFromView();
    const existing = docs.find(
      (d) =>
        d.path === input.path &&
        d.scope === input.scope &&
        d.tabId === input.tabId
    );
    if (existing) {
      await activate(existing.id);
      jumpToLocation(input.line, input.column, input.length);
      return { ok: true };
    }
    const result =
      input.scope === "local"
        ? await opts.readLocal(input.path)
        : await opts.readRemote(input.tabId!, input.path);
    if ("error" in result) {
      // Caller opens a pager for oversized files; skip the toast here.
      if (result.error !== "too_large") {
        showToast(mapError(result.error), "error");
      }
      return { ok: false, error: result.error };
    }
    const filePath = result.path || input.path;
    const doc: EditorDoc = result.kind === "image"
      ? {
          id: `ed-${++docSeq}`,
          scope: input.scope,
          tabId: input.tabId,
          path: filePath,
          name: basename(filePath),
          kind: "image",
          content: "",
          original: "",
          dataUrl: result.dataUrl,
          mime: result.mime,
          dirty: false,
          readonly: true,
        }
      : {
          id: `ed-${++docSeq}`,
          scope: input.scope,
          tabId: input.tabId,
          path: filePath,
          name: basename(filePath),
          kind: "text",
          content: "",
          original: "",
          dirty: false,
        };
    if (result.kind === "text") applyRead(doc, result);
    docs.push(doc);
    await activate(doc.id, false);
    jumpToLocation(input.line, input.column, input.length);
    // A file in the middle of a merge opens on its first conflict.
    if (input.line == null && doc.kind === "text" && hasConflictMarkers(doc.content)) gotoConflict(view, 1);
    return { ok: true };
  }

  const extensions: Extension[] = [
    basicSetup,
    oneDarkTheme,
    syntaxHighlighting(driftHighlightStyle),
    indentCompartment.of([]),
    wrapCompartment.of(wrapOn ? EditorView.lineWrapping : []),
    driftEditorTheme,
    conflictTheme,
    conflictExtension({
      resolveWithAI: opts.onResolveConflictAI
        ? async (payload) => {
            const doc = activeDoc();
            if (!doc || doc.scope !== "local") return { error: "not_local" };
            return opts.onResolveConflictAI!(doc.path, payload);
          }
        : undefined,
      onError: (code) => showToast(code === "claude_not_found" ? t("gc.noClaude") : t("cf.aiFailed"), "error"),
    }),
    search({
      top: true,
      createPanel: createSimpleSearchPanel,
    }),
    languageCompartment.of([]),
    readOnlyCompartment.of(EditorState.readOnly.of(true)),
    // Fallback when no language module supplies commentTokens (e.g. unknown ext).
    Prec.lowest(
      EditorState.languageData.of(() => [
        {
          commentTokens: {
            line: "//",
            block: { open: "/*", close: "*/" },
          },
        },
      ])
    ),
    Prec.highest(
      keymap.of([
        indentWithTab,
        {
          key: "Mod-s",
          run: () => {
            void saveActive();
            return true;
          },
        },
        {
          key: "Mod-f",
          run: () => openFind(),
        },
        {
          key: "Mod-Shift-v",
          run: () => togglePreview(),
        },
        {
          key: "Alt-z",
          run: () => {
            wrapOn = !wrapOn;
            try {
              localStorage.setItem(WRAP_KEY, wrapOn ? "1" : "0");
            } catch {
              /* ignore */
            }
            view.dispatch({
              effects: wrapCompartment.reconfigure(
                wrapOn ? EditorView.lineWrapping : []
              ),
            });
            return true;
          },
        },
        {
          key: "Mod-/",
          run: toggleComment,
        },
        {
          key: "Mod-]",
          run: indentMore,
        },
        {
          key: "Mod-[",
          run: indentLess,
        },
        {
          key: "Mod-w",
          run: () => {
            const doc = activeDoc();
            if (doc) void closeDoc(doc.id);
            return true;
          },
        },
      ])
    ),
    cmPlaceholder(t("editor.placeholder")),
    EditorView.updateListener.of((update) => {
      const doc = activeDoc();
      if (!doc || doc.kind !== "text") return;
      if (update.docChanged) {
        doc.content = update.state.sliceDoc();
        doc.dirty = doc.content !== doc.original;
        schedulePreview();
        renderTabs();
        syncChrome();
      } else if (update.selectionSet) {
        syncChrome();
      }
    }),
  ];
  let reportedDirty = "";
  const states = new Map<string, EditorState>();
  let shownId: string | null = null;
  const view = new EditorView({ parent: bodyEl, state: freshState("") });

  // Keep the preview roughly aligned with the source while scrolling.
  view.scrollDOM.addEventListener("scroll", () => {
    if (previewEl.classList.contains("hidden") || syncingScroll) return;
    const src = view.scrollDOM;
    const max = src.scrollHeight - src.clientHeight;
    if (max <= 0) return;
    syncingScroll = true;
    previewEl.scrollTop = (src.scrollTop / max) * (previewEl.scrollHeight - previewEl.clientHeight);
    requestAnimationFrame(() => {
      syncingScroll = false;
    });
  });

  pinBtn.onclick = () => {
    const doc = activeDoc();
    if (!doc) return;
    opts.onPinToBoard?.({
      path: doc.path,
      scope: doc.scope,
      tabId: doc.tabId,
    });
  };
  saveBtn.onclick = () => void saveActive();
  closeBtn.onclick = () => {
    const doc = activeDoc();
    if (doc) void closeDoc(doc.id);
  };

  tabsEl.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const close = target.closest("[data-close]") as HTMLElement | null;
    if (close?.dataset.close) {
      e.preventDefault();
      e.stopPropagation();
      void closeDoc(close.dataset.close);
      return;
    }
    const tab = target.closest(".editor-tab") as HTMLElement | null;
    if (tab?.dataset.id) void activate(tab.dataset.id);
  });

  setOpen(false);

  return {
    openLocal: (
      path: string,
      loc?: { line?: number; column?: number; length?: number }
    ) =>
      openDoc({
        scope: "local",
        path,
        line: loc?.line,
        column: loc?.column,
        length: loc?.length,
      }),
    openRemote: (
      tabId: string,
      path: string,
      loc?: { line?: number; column?: number; length?: number }
    ) =>
      openDoc({
        scope: "remote",
        tabId,
        path,
        line: loc?.line,
        column: loc?.column,
        length: loc?.length,
      }),
    isOpen: () => !root.classList.contains("hidden") && docs.length > 0,
    isFocused: () => {
      if (root.classList.contains("hidden") || docs.length === 0) return false;
      if (view.hasFocus) return true;
      const active = document.activeElement;
      return !!active && root.contains(active);
    },
    getActivePath: () => activeDoc()?.path ?? null,
    getActiveDoc: () => {
      const d = activeDoc();
      return d ? { path: d.path, scope: d.scope, tabId: d.tabId } : null;
    },
    /** 지금 보고 있는 것이 내 PC 의 .md 면 그 경로·저장 안 됨 여부 */
    getActiveLocalMd: () => {
      const d = activeDoc();
      return d && d.scope === "local" && d.kind === "text" && /\.md$/i.test(d.path) ? { path: d.path, dirty: d.dirty } : null;
    },
    listOpenPaths: () => docs.map((d) => ({ path: d.path, name: d.name })),
    closeActive: async () => {
      const doc = activeDoc();
      if (!doc) return false;
      await closeDoc(doc.id);
      return true;
    },
    saveActive: () => saveActive(),
    find: () => openFind(),
    toggleComment: () => {
      const doc = activeDoc();
      if (!doc || doc.kind !== "text" || doc.readonly) return false;
      if (!view.hasFocus) view.focus();
      return toggleComment(view);
    },
  };
}
