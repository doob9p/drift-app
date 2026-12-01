/** Tiny escape + markdown-ish preview for board artifact sticky cards. */

const PREVIEW_MAX_CHARS = 80_000;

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
 * Very small markdown subset → safe HTML. Not a full parser; good enough
 * for sticky-note previews of Claude-written docs.
 */
export function renderArtifactHtml(path: string, raw: string): string {
  const text =
    raw.length > PREVIEW_MAX_CHARS
      ? `${raw.slice(0, PREVIEW_MAX_CHARS)}\n\n…`
      : raw;

  if (!isMarkdownPath(path)) {
    return `<pre class="artifact-pre">${escapeHtml(text)}</pre>`;
  }

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inCode = false;
  let codeLang = "";
  let codeBuf: string[] = [];
  let listOpen = false;

  const closeList = () => {
    if (listOpen) {
      out.push("</ul>");
      listOpen = false;
    }
  };

  const flushCode = () => {
    out.push(
      `<pre class="artifact-code" data-lang="${escapeHtml(codeLang)}"><code>${escapeHtml(codeBuf.join("\n"))}</code></pre>`
    );
    codeBuf = [];
    codeLang = "";
  };

  const inline = (s: string): string => {
    let t = escapeHtml(s);
    t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
    t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    t = t.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>");
    t = t.replace(
      /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
      '<a href="$2" rel="noreferrer" target="_blank">$1</a>'
    );
    return t;
  };

  for (const line of lines) {
    const fence = line.match(/^```\s*([\w-]*)\s*$/);
    if (fence) {
      if (inCode) {
        flushCode();
        inCode = false;
      } else {
        closeList();
        inCode = true;
        codeLang = fence[1] || "";
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      closeList();
      const level = heading[1]!.length;
      out.push(`<h${level}>${inline(heading[2]!)}</h${level}>`);
      continue;
    }

    const li = line.match(/^\s*[-*]\s+(.+)$/);
    if (li) {
      if (!listOpen) {
        out.push("<ul>");
        listOpen = true;
      }
      out.push(`<li>${inline(li[1]!)}</li>`);
      continue;
    }

    if (!line.trim()) {
      closeList();
      out.push("");
      continue;
    }

    closeList();
    out.push(`<p>${inline(line)}</p>`);
  }

  if (inCode) flushCode();
  closeList();
  return `<div class="artifact-md">${out.join("\n")}</div>`;
}
