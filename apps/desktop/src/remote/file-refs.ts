/** File names an agent mentions, so a phone can open them. */
export type FileRef = { start: number; end: number; path: string; line?: number };

const EXT = "tsx?|jsx?|mjs|cjs|json|md|css|scss|html|py|go|rs|java|kt|swift|sh|ya?ml|toml|sql|vue|svelte|cc?|cpp|h|txt";
const REF = new RegExp(`((?:[\\w@.\\-가-힣\\[\\]]*/)*[\\w@.\\-\\[\\]]+\\.(?:${EXT}))(?![\\w/-])(?::(\\d+))?`, "g");

/**
 * In running text a bare "Node.js" is not a file: it needs a folder or a line.
 * `code`: the text was written as code, where a bare name is meant literally.
 */
export function findFileRefs(text: string, code = false): FileRef[] {
  const out: FileRef[] = [];
  for (const m of text.matchAll(REF)) {
    const [all, path, line] = m as unknown as [string, string, string | undefined];
    // Part of a web address.
    if (/:\/\/\S*$/.test(text.slice(0, m.index)) || path.startsWith("//")) continue;
    if (!code && !path.includes("/") && !line) continue;
    out.push({ start: m.index, end: m.index + all.length, path, ...(line ? { line: Number(line) } : {}) });
  }
  return out;
}

/** Turns the file names in a rendered message into buttons (`data-path`, `data-line`). */
export function linkFileRefs(root: HTMLElement): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const node of texts) {
    // Code blocks are for copying, and web links already go somewhere.
    if (node.parentElement?.closest("pre, a")) continue;
    const refs = findFileRefs(node.data, !!node.parentElement?.closest("code"));
    // Last first, so the earlier positions stay true.
    for (const ref of refs.reverse()) {
      const rest = node.splitText(ref.start);
      rest.splitText(ref.end - ref.start);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "file-ref";
      button.dataset.path = ref.path;
      if (ref.line) button.dataset.line = String(ref.line);
      rest.replaceWith(button);
      button.append(rest);
    }
  }
}
