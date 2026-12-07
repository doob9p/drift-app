/** Pure memo-search helpers (no Electron / fs) so they can be unit tested. */

export type JournalSearchHit = {
  id: string;
  /** Body excerpt around the first hit; empty when only the title matched. */
  snippet: string;
};

/** Lowercased, whitespace-separated terms; every term must match. */
export function searchTerms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/** Markdown body → plain one-line text (images/HTML dropped, link text kept). */
export function plainText(body: string): string {
  return body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function matchesAll(haystack: string, terms: string[]): boolean {
  const h = haystack.toLowerCase();
  return terms.every((t) => h.includes(t));
}

/** ~`width` chars of `text` centered on the earliest term hit, with ellipses. */
export function buildSnippet(text: string, terms: string[], width = 90): string {
  const lower = text.toLowerCase();
  let at = -1;
  for (const t of terms) {
    const i = lower.indexOf(t);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return "";
  const start = Math.max(0, at - Math.floor(width / 3));
  const end = Math.min(text.length, start + width);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

export function searchNotes(
  notes: { id: string; title: string; body: string }[],
  query: string
): JournalSearchHit[] {
  const terms = searchTerms(query);
  if (!terms.length) return [];
  const hits: JournalSearchHit[] = [];
  for (const n of notes) {
    const text = plainText(n.body);
    if (!matchesAll(`${n.title} ${text}`, terms)) continue;
    hits.push({ id: n.id, snippet: buildSnippet(text, terms) });
  }
  return hits;
}
