/**
 * Pictures in the chat view: shown as thumbnails, typed into the CLI as paths.
 * A "token" is a path as it is typed (shell-quoted when it needs to be).
 */
const KEY = "drift.claudeImages.";
const EXT = "(?:png|jpe?g|gif|webp)";
const QUOTED = `'(?:[^']|'\\\\''|'')+\\.${EXT}'`;
const BARE = `(?:\\/|[A-Za-z]:\\\\)[^\\s'"]+\\.${EXT}`;
const TOKEN = `(?:${QUOTED}|${BARE})`;

export function unquotePath(token: string): string {
  if (!token.startsWith("'")) return token;
  return token.slice(1, -1).replace(/'\\''|''/g, "'");
}

/**
 * Takes the pictures out of text headed for the message box: ones pasted on
 * their own, or a text that is nothing but paths (attach, drop). A path inside
 * a sentence stays where it is.
 */
export function splitImages(text: string): { text: string; images: string[] } {
  const images: string[] = [];
  let rest = text.replace(new RegExp(`\\x1b\\[200~(${TOKEN})\\x1b\\[201~ ?`, "gi"), (_m, token: string) => {
    images.push(token);
    return "";
  });
  // Quoted, or absolute: a plain word means this is a sentence.
  const anyPath = `(?:'(?:[^']|'\\\\''|'')*'|(?:\\/|[A-Za-z]:)[^\\s']*)`;
  if (new RegExp(`^\\s*${anyPath}(?:\\s+${anyPath})*\\s*$`).test(rest)) {
    const paths = rest.match(new RegExp(anyPath, "g")) ?? [];
    const isImage = new RegExp(`^${TOKEN}$`, "i");
    if (paths.some((p) => isImage.test(p))) {
      images.push(...paths.filter((p) => isImage.test(p)));
      const others = paths.filter((p) => !isImage.test(p));
      rest = others.length ? `${others.join(" ")} ` : "";
    }
  }
  return { text: rest.replace(/\x1b\[20[01]~/g, ""), images };
}

export function loadImages(cardId: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY + cardId) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function saveImages(cardId: string, images: string[]): void {
  if (images.length) localStorage.setItem(KEY + cardId, JSON.stringify(images));
  else localStorage.removeItem(KEY + cardId);
}

/** A thumbnail; the file name stands in when the file can't be read. */
export function thumbnail(token: string, preview: (path: string) => Promise<string | null>): HTMLElement {
  const path = unquotePath(token);
  const name = path.split(/[\\/]/).pop()!;
  const box = document.createElement("span");
  box.className = "claude-chat-thumb";
  box.title = name;
  const img = document.createElement("img");
  img.alt = name;
  box.append(img);
  void preview(path)
    .catch(() => null)
    .then((url) => {
      if (url) img.src = url;
      else box.textContent = name;
    });
  return box;
}

const REFS_KEY = "drift.claudeRefs.";

/** References waiting in the message box, as the text they are sent as. */
export function loadRefs(cardId: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(REFS_KEY + cardId) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function saveRefs(cardId: string, refs: string[]): void {
  if (refs.length) localStorage.setItem(REFS_KEY + cardId, JSON.stringify(refs));
  else localStorage.removeItem(REFS_KEY + cardId);
}
