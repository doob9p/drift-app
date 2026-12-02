/** Markdown / plain preview for board artifact sticky cards. */

import { marked } from "marked";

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
