import { Editor, Extension, type Range } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { createLowlight, common } from "lowlight";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Link from "@tiptap/extension-link";
import Underline from "@tiptap/extension-underline";
import { TableKit } from "@tiptap/extension-table";
import { BubbleMenu } from "@tiptap/extension-bubble-menu";
import { PluginKey } from "@tiptap/pm/state";
import { Suggestion, type SuggestionProps } from "@tiptap/suggestion";
import { marked } from "marked";
import TurndownService from "turndown";
import { t } from "./i18n.js";

function filesFromDataTransfer(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  if (dt.files?.length) return [...dt.files];
  const out: File[] = [];
  for (const item of dt.items || []) {
    if (item.kind === "file") {
      const f = item.getAsFile();
      if (f) out.push(f);
    }
  }
  return out;
}

export type JournalFocusWhere = "end" | "start" | "preserve";

export type JournalEditorController = {
  getMarkdown: () => string;
  setMarkdown: (md: string) => void;
  setEditable: (editable: boolean) => void;
  focus: (where?: JournalFocusWhere) => void;
  isFocused: () => boolean;
  destroy: () => void;
  getNoteId: () => string;
};

export type JournalEditorHandlers = {
  noteId: string;
  initialMarkdown?: string;
  placeholder?: string;
  onChange: (markdown: string) => void;
  saveAsset: (input: {
    mime: string;
    dataBase64: string;
    name?: string;
  }) => Promise<{ ok: true; relativePath: string } | { error: string }>;
  pickImage?: () => Promise<File | null>;
  /** Open an http(s) link from the memo in a board web card. */
  onOpenLink?: (url: string) => void;
};

marked.setOptions({ gfm: true, breaks: true });

/** Saved form of an empty paragraph (blank line the user typed for spacing). */
const EMPTY_PARAGRAPH_MD = "&nbsp;";

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
  // Turndown drops blank blocks, so spacer lines vanished after reopening.
  // Keep empty <p> as an explicit &nbsp; paragraph; mdToHtml turns it back.
  blankReplacement: (_content, node) => {
    if (node.nodeName === "P") return `\n\n${EMPTY_PARAGRAPH_MD}\n\n`;
    return (node as { isBlock?: boolean }).isBlock ? "\n\n" : "";
  },
});

/**
 * For pasting MD *source* that arrives wrapped in HTML (one <p> per line, with
 * maybe a few inline marks already rendered). Escaping off so "# " / "- " stay
 * markdown syntax instead of becoming "\\# " / "\\- ".
 */
const pasteTurndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
});
pasteTurndown.escape = (str: string) => str;

// Turndown escapes "1." at line start but not "1)", which marked (GFM) also
// reads as an ordered list — so "1) 항목" lines turned into lists on reopen.
{
  const baseEscape = turndown.escape.bind(turndown);
  turndown.escape = (str: string) =>
    baseEscape(str).replace(/^(\s*\d+)\)(?=\s)/gm, "$1\\)");
}

/** One GFM table cell: inline markdown, line breaks as <br>, pipes escaped. */
function tableCellMd(cell: HTMLElement): string {
  return turndown
    .turndown(cell.innerHTML)
    .trim()
    .replace(/\s*\n+\s*/g, "<br>")
    .replace(/\|/g, "\\|");
}

// Tables round-trip as GFM pipe tables (turndown core has no table support,
// and without this the editor flattened cells into one run-on line).
turndown.addRule("table", {
  filter: "table",
  replacement: (_content, node) => {
    const rows = Array.from((node as HTMLTableElement).rows);
    if (!rows.length) return "";
    const grid = rows.map((r) =>
      Array.from(r.cells).map((c) => tableCellMd(c as HTMLElement))
    );
    const cols = Math.max(...grid.map((r) => r.length));
    const line = (cells: string[]) =>
      `| ${Array.from({ length: cols }, (_, i) => cells[i] ?? "").join(" | ")} |`;
    const out = [
      line(grid[0]!),
      `| ${Array.from({ length: cols }, () => "---").join(" | ")} |`,
      ...grid.slice(1).map(line),
    ];
    return `\n\n${out.join("\n")}\n\n`;
  },
});

turndown.addRule("taskItem", {
  filter: (node) =>
    node.nodeName === "LI" &&
    (node as HTMLElement).getAttribute("data-type") === "taskItem",
  replacement: (content, node) => {
    const checked =
      (node as HTMLElement).getAttribute("data-checked") === "true" ||
      Boolean((node as HTMLElement).querySelector("input[checked]"));
    const text = content.replace(/^\s*\[[ xX]\]\s*/, "").trim();
    return `- [${checked ? "x" : " "}] ${text}\n`;
  },
});

export function mediaSrcForNote(noteId: string, relativePath: string): string {
  const rel = relativePath.replace(/^\/+/, "");
  return `drift-journal://${encodeURIComponent(noteId)}/${rel}`;
}

function prepMarkdownIn(noteId: string, md: string): string {
  return md.replace(
    /!\[([^\]]*)\]\((media\/[^)\s]+)\)/g,
    (_m, alt: string, path: string) =>
      `![${alt}](${mediaSrcForNote(noteId, path)})`
  );
}

function prepMarkdownOut(noteId: string, md: string): string {
  const enc = encodeURIComponent(noteId);
  const re = new RegExp(
    `drift-journal://(?:${enc}|${noteId})/(media/[^)\\s]+)`,
    "g"
  );
  return md.replace(re, (_m, path: string) => path);
}

function mdToHtml(noteId: string, md: string): string {
  const prepared = prepMarkdownIn(noteId, md || "");
  const html = marked.parse(prepared, { async: false }) as string;
  // Spacer paragraphs saved as &nbsp; → truly empty <p> (no stray space char).
  // marked ends every code block with "\n"; without trimming, each reopen
  // would add another blank line at the end of code blocks.
  return html
    .replace(/<p>(?:&nbsp;|\u00a0)<\/p>/g, "<p></p>")
    .replace(/\n<\/code><\/pre>/g, "</code></pre>");
}

/**
 * Turndown collapses whitespace, so indentation typed/pasted at the start of a
 * line ("    1) 하위 항목") was lost on save. Pin it as no-break spaces, which
 * survive both turndown and marked, so the line reopens indented.
 */
function pinLeadingIndent(html: string): string {
  if (!/[>\n] {1,}|\t/.test(html)) return html;
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const walker = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n as Text;
    if (text.parentElement?.closest("pre, code")) continue;
    // Line start = first text in its block, or right after a <br>.
    const prev = text.previousSibling;
    const atLineStart = prev ? prev.nodeName === "BR" : true;
    if (!atLineStart) continue;
    const m = /^[ \t]+/.exec(text.data);
    if (!m || m[0].length === text.data.length) continue;
    const pinned = m[0].replace(/\t/g, "    ").replace(/ /g, "\u00a0");
    text.data = pinned + text.data.slice(m[0].length);
  }
  return tpl.innerHTML;
}

function htmlToMd(noteId: string, html: string): string {
  const md = turndown.turndown(pinLeadingIndent(html || ""));
  return prepMarkdownOut(noteId, md);
}

async function fileToAssetPayload(file: File): Promise<{
  mime: string;
  dataBase64: string;
  name: string;
} | null> {
  if (!file.type.startsWith("image/")) return null;
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return {
    mime: file.type || "image/png",
    dataBase64: btoa(bin),
    name: file.name || "image.png",
  };
}

type SlashItem = {
  id: string;
  title: string;
  keywords: string;
  run: (editor: Editor, range: Range) => void | Promise<void>;
};

function slashItems(
  onPickImage: () => void | Promise<void>
): SlashItem[] {
  return [
    {
      id: "h1",
      title: t("journal.slash.h1"),
      keywords: "h1 heading title",
      run: (editor, range) => {
        editor.chain().focus().deleteRange(range).setHeading({ level: 1 }).run();
      },
    },
    {
      id: "h2",
      title: t("journal.slash.h2"),
      keywords: "h2 heading",
      run: (editor, range) => {
        editor.chain().focus().deleteRange(range).setHeading({ level: 2 }).run();
      },
    },
    {
      id: "h3",
      title: t("journal.slash.h3"),
      keywords: "h3 heading",
      run: (editor, range) => {
        editor.chain().focus().deleteRange(range).setHeading({ level: 3 }).run();
      },
    },
    {
      id: "h4",
      title: t("journal.slash.h4"),
      keywords: "h4 heading",
      run: (editor, range) => {
        editor.chain().focus().deleteRange(range).setHeading({ level: 4 }).run();
      },
    },
    {
      id: "bullet",
      title: t("journal.slash.bullet"),
      keywords: "bullet list ul",
      run: (editor, range) => {
        editor.chain().focus().deleteRange(range).toggleBulletList().run();
      },
    },
    {
      id: "ordered",
      title: t("journal.slash.ordered"),
      keywords: "numbered ordered ol",
      run: (editor, range) => {
        editor.chain().focus().deleteRange(range).toggleOrderedList().run();
      },
    },
    {
      id: "todo",
      title: t("journal.slash.todo"),
      keywords: "todo task checkbox",
      run: (editor, range) => {
        editor.chain().focus().deleteRange(range).toggleTaskList().run();
      },
    },
    {
      id: "quote",
      title: t("journal.slash.quote"),
      keywords: "quote blockquote",
      run: (editor, range) => {
        editor.chain().focus().deleteRange(range).toggleBlockquote().run();
      },
    },
    {
      id: "code",
      title: t("journal.slash.code"),
      keywords: "code block",
      run: (editor, range) => {
        editor.chain().focus().deleteRange(range).toggleCodeBlock().run();
      },
    },
    {
      id: "hr",
      title: t("journal.slash.divider"),
      keywords: "divider hr horizontal",
      run: (editor, range) => {
        editor.chain().focus().deleteRange(range).setHorizontalRule().run();
      },
    },
    {
      id: "image",
      title: t("journal.slash.image"),
      keywords: "image picture photo",
      run: async (editor, range) => {
        editor.chain().focus().deleteRange(range).run();
        await onPickImage();
      },
    },
  ];
}

/**
 * Notion-style: Backspace at the start of a heading/code block/quote/list item
 * first strips that block formatting, leaving a plain paragraph. A second
 * Backspace then joins as usual. Runs before StarterKit's keymap (priority).
 */
const codeHighlighter = createLowlight(common);

const BackspaceResetBlock = Extension.create({
  name: "journalBackspaceReset",
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      Backspace: ({ editor }) => {
        const { selection } = editor.state;
        if (!selection.empty) return false;
        const { $from } = selection;
        if ($from.parentOffset !== 0) return false;
        const parent = $from.parent;
        if (parent.type.name === "heading" || parent.type.name === "codeBlock") {
          return editor.commands.setNode("paragraph");
        }
        if (parent.type.name !== "paragraph") return false;
        for (let d = $from.depth - 1; d > 0; d--) {
          const name = $from.node(d).type.name;
          if (name === "listItem" || name === "taskItem") {
            return editor.commands.liftListItem(name);
          }
          if (name === "blockquote") {
            return editor.commands.toggleBlockquote();
          }
        }
        return false;
      },
    };
  },
});

function createSlashExtension(
  getItems: () => SlashItem[]
): Extension {
  return Extension.create({
    name: "journalSlash",
    addProseMirrorPlugins() {
      const editor = this.editor;
      return [
        Suggestion<SlashItem, SlashItem>({
          editor,
          char: "/",
          pluginKey: new PluginKey("journalSlash"),
          startOfLine: false,
          allowSpaces: false,
          items: ({ query }) => {
            const q = query.toLowerCase().trim();
            return getItems().filter(
              (item) =>
                !q ||
                item.title.toLowerCase().includes(q) ||
                item.keywords.includes(q)
            );
          },
          command: ({ editor: ed, range, props }) => {
            void props.run(ed, range);
          },
          render: () => {
            let root: HTMLDivElement | null = null;
            let unmount: (() => void) | null = null;
            let selected = 0;
            let latest: SuggestionProps<SlashItem, SlashItem> | null = null;

            const paint = () => {
              if (!root || !latest) return;
              const items = latest.items;
              selected = Math.max(0, Math.min(selected, items.length - 1));
              root.innerHTML = items.length
                ? items
                    .map(
                      (item, i) =>
                        `<button type="button" class="journal-slash-item${i === selected ? " is-active" : ""}" data-i="${i}">${escapeHtml(item.title)}</button>`
                    )
                    .join("")
                : `<div class="journal-slash-empty">${escapeHtml(t("journal.slash.empty"))}</div>`;
              root.querySelectorAll("[data-i]").forEach((btn) => {
                btn.addEventListener("mousedown", (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const i = Number((btn as HTMLElement).dataset.i);
                  const item = items[i];
                  if (item && latest) latest.command(item);
                });
              });
            };

            return {
              onStart: (props) => {
                latest = props;
                selected = 0;
                root = document.createElement("div");
                root.className = "journal-slash-menu";
                root.addEventListener("keydown", (e) => e.stopPropagation());
                root.addEventListener("keyup", (e) => e.stopPropagation());
                paint();
                unmount = props.mount(root);
              },
              onUpdate: (props) => {
                latest = props;
                paint();
              },
              onKeyDown: ({ event }) => {
                if (!latest) return false;
                if (event.key === "ArrowDown") {
                  selected += 1;
                  paint();
                  return true;
                }
                if (event.key === "ArrowUp") {
                  selected -= 1;
                  paint();
                  return true;
                }
                if (event.key === "Enter") {
                  const item = latest.items[selected];
                  if (item) latest.command(item);
                  return true;
                }
                if (event.key === "Escape") {
                  return true;
                }
                return false;
              },
              onExit: () => {
                unmount?.();
                unmount = null;
                root = null;
                latest = null;
              },
            };
          },
        }),
      ];
    },
  });
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Prefer MD→HTML when clipboard is source markdown (Cursor/Notion paste). */
function looksLikeMarkdownSource(text: string): boolean {
  const t = text.replace(/\r\n/g, "\n").trim();
  if (!t || t.length < 2) return false;
  if (/^#{1,6}\s+\S/m.test(t)) return true;
  if (/^```/m.test(t)) return true;
  if (/^---\s*$/m.test(t)) return true;
  if (/^>\s+\S/m.test(t)) return true;
  if (/^[-*+]\s+\S/m.test(t) && t.includes("\n")) return true;
  if (/^\d+\.\s+\S/m.test(t) && t.includes("\n")) return true;
  if (/\[[^\]]+\]\([^)]+\)/.test(t)) return true;
  if (/(\*\*|__).+\1/.test(t) || /~~.+~~/.test(t)) return true;
  return false;
}

function stripClipboardChrome(html: string): string {
  // Chromium wraps plain text in meta/span chrome — ignore that.
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?(?:html|body|meta|head|span|font|br)(?:\s[^>]*)?>/gi, "")
    .replace(/&nbsp;/gi, " ")
    .trim();
}

/**
 * True when the clipboard holds already-rendered structure (headings, lists,
 * tables…) — then the editor's own HTML paste is right. <p>/<div> alone are
 * just line wrappers (ProseMirror, Notion, VS Code put raw MD source one line
 * per <p>/<div>), and inline marks don't make MD source "rendered".
 */
function clipboardHtmlHasBlocks(html: string | undefined): boolean {
  if (!html?.trim()) return false;
  return /<(?:h[1-6]|ul|ol|li|pre|blockquote|table|img|hr)\b/i.test(
    stripClipboardChrome(html)
  );
}

/** MD text for a source-style paste, keeping inline marks the HTML carried. */
function markdownFromSourceClipboard(
  plain: string,
  html: string | undefined
): string {
  if (!html?.trim() || !/<(?:strong|b|em|i|code|a|s|del)\b/i.test(html)) {
    return plain;
  }
  try {
    const md = pasteTurndown.turndown(html).trim();
    return md || plain;
  } catch {
    return plain;
  }
}

function buildBubbleMenu(): HTMLElement {
  const el = document.createElement("div");
  el.className = "journal-bubble-menu";
  el.innerHTML = `
    <button type="button" tabindex="-1" data-cmd="bold" data-tip="Bold" aria-label="Bold"><b>B</b></button>
    <button type="button" tabindex="-1" data-cmd="italic" data-tip="Italic" aria-label="Italic"><i>I</i></button>
    <button type="button" tabindex="-1" data-cmd="strike" data-tip="Strike" aria-label="Strike"><s>S</s></button>
    <button type="button" tabindex="-1" data-cmd="code" data-tip="Code" aria-label="Code">&lt;/&gt;</button>
    <button type="button" tabindex="-1" data-cmd="underline" data-tip="Underline" aria-label="Underline"><u>U</u></button>
    <button type="button" tabindex="-1" data-cmd="link" data-tip="Link" aria-label="Link">Link</button>
  `;
  el.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  el.addEventListener("keydown", (e) => e.stopPropagation());
  return el;
}

/** Visual width of one Tab press in normal paragraphs (non-breaking spaces survive markdown round-trip). */
const JOURNAL_INDENT = "    ";

/**
 * Notion-style Tab: indent/outdent list items when possible, but never let the
 * browser move focus to card chrome (more / minimize / close) or the bubble menu.
 * StarterKit's list Tab returns false outside a sinkable item — that used to
 * fall through to default focus navigation.
 */
const JournalTabTrap = Extension.create({
  name: "journalTabTrap",
  // Above list-item defaults so we always preventDefault after trying sink/lift.
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      Tab: ({ editor }) => {
        if (
          editor.commands.sinkListItem("listItem") ||
          editor.commands.sinkListItem("taskItem")
        ) {
          return true;
        }
        // Outside lists: word-processor style indent. Code blocks get a real tab.
        if (editor.isActive("codeBlock")) {
          editor.commands.insertContent("\t");
        } else {
          editor.commands.insertContent(JOURNAL_INDENT);
        }
        return true;
      },
      "Shift-Tab": ({ editor }) => {
        if (
          editor.commands.liftListItem("listItem") ||
          editor.commands.liftListItem("taskItem")
        ) {
          return true;
        }
        // Outside lists: remove up to one indent's worth of leading spaces before the caret.
        const { $from } = editor.state.selection;
        const before = $from.parent.textBetween(0, $from.parentOffset, "\n", "￼");
        const m = before.match(/[  \t]+$/);
        if (m) {
          const n = Math.min(m[0].length, JOURNAL_INDENT.length);
          const tr = editor.state.tr.delete($from.pos - n, $from.pos);
          editor.view.dispatch(tr);
        }
        return true;
      },
    };
  },
});

export function mountJournalEditor(
  host: HTMLElement,
  handlers: JournalEditorHandlers
): JournalEditorController {
  let noteId = handlers.noteId;
  const bubbleEl = buildBubbleMenu();
  document.body.append(bubbleEl);

  // Toolbar sits above the ProseMirror host; editor mounts into a child shell.
  host.classList.add("journal-editor-root");
  host.replaceChildren();
  const shell = document.createElement("div");
  shell.className = "journal-editor-shell";
  host.append(shell);

  const insertImageFile = async (file: File) => {
    const payload = await fileToAssetPayload(file);
    if (!payload) return;
    const saved = await handlers.saveAsset(payload);
    if (!("ok" in saved) || !saved.ok) return;
    const src = mediaSrcForNote(noteId, saved.relativePath);
    editor.chain().focus().setImage({ src, alt: file.name }).run();
  };

  const pickAndInsert = async () => {
    if (handlers.pickImage) {
      const file = await handlers.pickImage();
      if (file) await insertImageFile(file);
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) void insertImageFile(file);
    };
    input.click();
  };

  const items = () => slashItems(pickAndInsert);

  const editor = new Editor({
    element: shell,
    extensions: [
      BackspaceResetBlock,
      StarterKit.configure({
        // Match Cursor/Notion ATX depth (#### etc. used in planning docs).
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        codeBlock: false,
      }),
      CodeBlockLowlight.configure({ lowlight: codeHighlighter }),
      Underline,
      Link.configure({ openOnClick: false, autolink: true }),
      Image.configure({ allowBase64: false }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({ table: { resizable: false } }),
      JournalTabTrap,
      Placeholder.configure({
        placeholder:
          handlers.placeholder || t("journal.placeholder"),
      }),
      BubbleMenu.configure({
        element: bubbleEl,
      }),
      createSlashExtension(items),
    ],
    content: mdToHtml(noteId, handlers.initialMarkdown || ""),
    editorProps: {
      attributes: {
        class: "journal-prose",
        spellcheck: "true",
      },
      handleDOMEvents: {
        keydown: (_view, event) => {
          // Keep board/window shortcuts from seeing editor keys. Tab itself is
          // handled (and preventDefault'd) by JournalTabTrap / list keymaps.
          if (event.key === "Tab") {
            event.stopPropagation();
            // Don't return true here — let TipTap keymaps run first.
            return false;
          }
          event.stopPropagation();
          return false;
        },
        keyup: (_view, event) => {
          event.stopPropagation();
          return false;
        },
      },
      handleClick: (_view, _pos, event) => {
        const target = event.target as HTMLElement | null;
        const a = target?.closest?.("a[href]") as HTMLAnchorElement | null;
        const href = a?.getAttribute("href") ?? "";
        if (!a || !/^https?:\/\//i.test(href) || !handlers.onOpenLink) return false;
        event.preventDefault();
        handlers.onOpenLink(href);
        return true;
      },
      handlePaste: (_view, event) => {
        const files = filesFromDataTransfer(event.clipboardData);
        const images = files.filter((f) => f.type.startsWith("image/"));
        if (images.length) {
          event.preventDefault();
          void (async () => {
            for (const file of images) await insertImageFile(file);
          })();
          return true;
        }
        const plain = event.clipboardData?.getData("text/plain") ?? "";
        const htmlClip = event.clipboardData?.getData("text/html");
        // Paste MD source (e.g. from Desktop .md / Cursor / another editor
        // showing raw MD) as rendered blocks.
        if (
          plain &&
          !clipboardHtmlHasBlocks(htmlClip) &&
          looksLikeMarkdownSource(plain)
        ) {
          event.preventDefault();
          editor.commands.insertContent(
            mdToHtml(noteId, markdownFromSourceClipboard(plain, htmlClip))
          );
          return true;
        }
        return false;
      },
      handleDrop: (_view, event) => {
        const files = filesFromDataTransfer(event.dataTransfer);
        const images = files.filter((f) => f.type.startsWith("image/"));
        if (!images.length) return false;
        event.preventDefault();
        void (async () => {
          for (const file of images) await insertImageFile(file);
        })();
        return true;
      },
    },
    onUpdate: ({ editor: ed }) => {
      handlers.onChange(htmlToMd(noteId, ed.getHTML()));
    },
  });

  // Indentation is stored as no-break spaces (see pinLeadingIndent). Copy it
  // out as plain spaces so pasted shell commands etc. still work. Runs after
  // ProseMirror's own copy handler has filled the clipboard.
  const plainSpacesOnCopy = (e: ClipboardEvent) => {
    const text = e.clipboardData?.getData("text/plain");
    if (text && text.includes("\u00a0")) {
      e.clipboardData!.setData("text/plain", text.replace(/\u00a0/g, " "));
    }
  };
  shell.addEventListener("copy", plainSpacesOnCopy);
  shell.addEventListener("cut", plainSpacesOnCopy);

  bubbleEl.querySelectorAll("[data-cmd]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const cmd = (btn as HTMLElement).dataset.cmd;
      if (cmd === "bold") editor.chain().focus().toggleBold().run();
      if (cmd === "italic") editor.chain().focus().toggleItalic().run();
      if (cmd === "strike") editor.chain().focus().toggleStrike().run();
      if (cmd === "code") editor.chain().focus().toggleCode().run();
      if (cmd === "underline") editor.chain().focus().toggleUnderline().run();
      if (cmd === "link") {
        const prev = editor.getAttributes("link").href as string | undefined;
        const href = window.prompt(t("journal.linkPrompt"), prev || "https://");
        if (href === null) return;
        if (!href.trim()) {
          editor.chain().focus().unsetLink().run();
          return;
        }
        editor.chain().focus().setLink({ href: href.trim() }).run();
      }
    });
  });

  return {
    getMarkdown: () => htmlToMd(noteId, editor.getHTML()),
    setMarkdown: (md) => {
      const next = md || "";
      const cur = htmlToMd(noteId, editor.getHTML());
      if (cur === next) return;
      editor.commands.setContent(mdToHtml(noteId, next), { emitUpdate: false });
    },
    setEditable: (editable) => editor.setEditable(editable, false),
    focus: (where: JournalFocusWhere = "preserve") => {
      requestAnimationFrame(() => {
        if (where === "end") editor.commands.focus("end");
        else if (where === "start") editor.commands.focus("start");
        else editor.commands.focus();
      });
    },
    isFocused: () => editor.isFocused,
    destroy: () => {
      editor.destroy();
      bubbleEl.remove();
      host.classList.remove("journal-editor-root");
      host.replaceChildren();
    },
    getNoteId: () => noteId,
  };
}
