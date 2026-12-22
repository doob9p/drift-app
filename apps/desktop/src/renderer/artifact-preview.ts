/** Markdown / plain preview for board artifact sticky cards. */

import { marked } from "marked";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import { highlightCode, tagHighlighter } from "@lezer/highlight";

const PREVIEW_MAX_CHARS = 80_000;

marked.setOptions({ gfm: true, breaks: true });

export function basenamePath(p: string): string {
  const parts = p.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || p;
}

export function isMarkdownPath(p: string): boolean {
  return /\.(md|mdx|markdown)$/i.test(p);
}

export function isDiffPath(p: string): boolean {
  return /\.(diff|patch)$/i.test(p);
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Render sticky-note file contents. Markdown paths use GFM (same engine as
 * the journal) so #### / --- / ~~strike~~ match Cursor preview.
 */
export function renderArtifactHtml(path: string, raw: string): string {
  const text =
    raw.length > PREVIEW_MAX_CHARS
      ? `${raw.slice(0, PREVIEW_MAX_CHARS)}\n\n…`
      : raw;

  if (!isMarkdownPath(path)) {
    return `<pre class="artifact-pre">${escapeHtml(text)}</pre>`;
  }

  const html = marked.parse(text, { async: false }) as string;
  return `<div class="artifact-md">${html}</div>`;
}

type HlSpec = { tag: unknown; color?: string };
let hlStyleReady = false;
const hlSpecs = ((oneDarkHighlightStyle as unknown as { specs: HlSpec[] }).specs ?? []).filter(
  (sp) => sp.color
);
const hlHighlighter = tagHighlighter(
  hlSpecs.map((sp, i) => ({ tag: sp.tag as never, class: `art-hl-${i}` }))
);

function ensureHlStyle(): void {
  if (hlStyleReady) return;
  hlStyleReady = true;
  const el = document.createElement("style");
  el.textContent = hlSpecs.map((sp, i) => `.art-hl-${i}{color:${sp.color}}`).join("\n");
  document.head.appendChild(el);
}

/** Same syntax colors as the editor (CodeMirror One Dark). Null when no grammar matches. */
export async function highlightArtifactHtml(path: string, raw: string): Promise<string | null> {
  if (isMarkdownPath(path) || isDiffPath(path)) return null;
  const desc = LanguageDescription.matchFilename(languages, basenamePath(path));
  if (!desc) return null;
  try {
    const support = await desc.load();
    const text =
      raw.length > PREVIEW_MAX_CHARS ? `${raw.slice(0, PREVIEW_MAX_CHARS)}\n\n…` : raw;
    const tree = support.language.parser.parse(text);
    ensureHlStyle();
    let out = "";
    highlightCode(
      text,
      tree,
      hlHighlighter,
      (code, classes) => {
        const e = escapeHtml(code);
        out += classes ? `<span class="${classes}">${e}</span>` : e;
      },
      () => {
        out += "\n";
      }
    );
    return `<pre class="artifact-pre">${out}</pre>`;
  } catch {
    return null;
  }
}

async function highlightLinesWith(
  desc: LanguageDescription | null,
  lines: string[]
): Promise<string[] | null> {
  if (!desc || !lines.length) return null;
  try {
    const support = await desc.load();
    const text = lines.join("\n");
    const tree = support.language.parser.parse(text);
    ensureHlStyle();
    const out: string[] = [];
    let cur = "";
    highlightCode(
      text,
      tree,
      hlHighlighter,
      (code, classes) => {
        const e = escapeHtml(code);
        cur += classes ? `<span class="${classes}">${e}</span>` : e;
      },
      () => {
        out.push(cur);
        cur = "";
      }
    );
    out.push(cur);
    return out.length === lines.length ? out : null;
  } catch {
    return null;
  }
}

/** Per-line highlighted HTML (same colors as the editor). Null when no grammar matches the path. */
export async function highlightLinesHtml(path: string, lines: string[]): Promise<string[] | null> {
  if (isMarkdownPath(path) || isDiffPath(path)) return null;
  return highlightLinesWith(LanguageDescription.matchFilename(languages, basenamePath(path)), lines);
}

/** Same, for a code fence language name (```tsx, ```json …). */
export async function highlightLinesByLang(lang: string, lines: string[]): Promise<string[] | null> {
  const name = lang.trim().toLowerCase();
  if (!name || name === "md" || name === "markdown" || name === "diff") return null;
  const desc =
    LanguageDescription.matchLanguageName(languages, name, true) ??
    LanguageDescription.matchFilename(languages, `x.${name}`);
  return highlightLinesWith(desc, lines);
}
