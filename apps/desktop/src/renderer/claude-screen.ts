/** The key hints under a Claude Code dialog ("enter to confirm · esc to cancel", "Space to toggle"…). */
const DIALOG_FOOTER =
  /\b(enter|esc|space|tab)\s+to\s+(confirm|cancel|select|submit|continue|go back|exit|close|toggle|navigate|skip)\b|↑\s*\/?\s*↓/i;

/** The last two non-blank rows: where a dialog draws its key hints. */
function footerRows(screen: string): string {
  return screen.split("\n").filter((l) => l.trim()).slice(-2).join("\n");
}

/** Claude Code's input box is drawn and no menu or dialog is up over it. */
export function claudeInputShown(screen: string): boolean {
  if (!/^\s*❯/m.test(screen) || /Enter to confirm|Esc to cancel/.test(screen)) return false;
  // Some dialogs spell the footer in lower case. Only the bottom rows count: a
  // reply higher up may quote the same words.
  return !DIALOG_FOOTER.test(footerRows(screen));
}

/** A dialog's key hints are on the bottom rows. */
export function claudeDialogFooter(screen: string): boolean {
  return DIALOG_FOOTER.test(footerRows(screen));
}

/**
 * The bottom of the screen that a dialog the chat cannot draw as buttons
 * occupies (lists, checkboxes, forms, login): from the last rule above it, or
 * the last rows when there is none. Common indentation is removed.
 */
export function claudeDialog(screen: string, maxRows = 24): string {
  const lines = screen.split("\n").map((l) => l.replace(/\s+$/, ""));
  let end = lines.length;
  while (end > 0 && !lines[end - 1]) end--;
  let top = end - 1;
  while (top >= 0 && end - top <= maxRows && !MENU_RULE.test(lines[top].trim())) top--;
  const rows = lines.slice(Math.max(top + 1, end - maxRows), end);
  while (rows.length && !rows[0]) rows.shift();
  const indent = Math.min(...rows.filter(Boolean).map((l) => l.length - l.trimStart().length));
  return rows.map((l) => l.slice(Number.isFinite(indent) ? indent : 0)).join("\n");
}

/**
 * The folder Claude Code asks to trust, while that screen is up, and the next
 * key towards "yes": an arrow until it is selected, then Enter. "No, exit" is
 * selected at first, so Enter alone would quit.
 */
export function claudeTrust(screen: string): { folder: string; key: string } | null {
  const lines = screen.split("\n").map((l) => l.trim());
  const start = lines.lastIndexOf("Trust this folder?");
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const filled = rest.filter(Boolean);
  if (!/enter to confirm/i.test(filled.slice(-2).join("\n"))) return null;
  const yes = rest.findIndex((l) => /^(❯\s*)?(\d\.\s*)?Yes, I trust this folder$/.test(l));
  const at = rest.findIndex((l) => l.startsWith("❯"));
  if (yes < 0 || at < 0) return null;
  // The path is the first block under the title; a long one wraps over rows.
  const first = rest.findIndex(Boolean);
  const end = rest.indexOf("", first);
  return { folder: rest.slice(first, end).join(""), key: at === yes ? "\r" : at < yes ? "\x1b[B" : "\x1b[A" };
}

/** A numbered choice Claude Code draws over its input box ("Switch model?" and the like). */
export type ClaudeMenu = { title: string; body: string; options: string[]; selected: number };

const MENU_OPTION = /^(❯\s*)?(\d+)\.\s+(\S.*)$/;
const MENU_RULE = /^[─━═▔▁-]{8,}$/;

/**
 * The menu on screen, read between the rule drawn above it and its
 * "enter to confirm" footer; null when there is none, or it cannot be steered
 * (no option marked as selected, numbers out of order).
 */
export function claudeMenu(screen: string): ClaudeMenu | null {
  const lines = screen.split("\n").map((l) => l.trim());
  let end = lines.length;
  while (end > 0 && !lines[end - 1]) end--;
  if (!claudeDialogFooter(screen)) return null;
  let last = end - 1;
  while (last >= 0 && !MENU_OPTION.test(lines[last])) last--;
  if (last < 0 || end - last > 6) return null;
  // Walk up to option 1: lines between options are their descriptions.
  const found: { at: number; n: number; text: string; on: boolean }[] = [];
  let first = -1;
  for (let i = last; i >= 0 && last - i < 30; i--) {
    const m = MENU_OPTION.exec(lines[i]);
    if (!m) continue;
    const n = Number(m[2]);
    if (found.length && n !== found[0].n - 1) return null;
    found.unshift({ at: i, n, text: m[3].trim(), on: !!m[1] });
    if (n === 1) {
      first = i;
      break;
    }
  }
  if (first < 0) return null;
  const selected = found.findIndex((o) => o.on);
  if (selected < 0) return null;
  let top = first - 1;
  while (top >= 0 && first - top <= 16 && !MENU_RULE.test(lines[top])) top--;
  if (top < 0 || !MENU_RULE.test(lines[top])) return null;
  const head = lines.slice(top + 1, first);
  const start = head.findIndex(Boolean);
  if (start < 0) return null;
  const paragraphs: string[] = [];
  let cur: string[] = [];
  for (const l of head.slice(start + 1)) {
    if (l) cur.push(l);
    else if (cur.length) (paragraphs.push(cur.join(" ")), (cur = []));
  }
  if (cur.length) paragraphs.push(cur.join(" "));
  return { title: head[start], body: paragraphs.join("\n"), options: found.map((o) => o.text), selected };
}

/** The next key towards picking option `index`: an arrow until it is selected, then Enter. */
export function claudeMenuKey(menu: ClaudeMenu, index: number): string {
  return index === menu.selected ? "\r" : index > menu.selected ? "\x1b[B" : "\x1b[A";
}

/**
 * Whether the chat view's "check the terminal" notice should show; null leaves
 * it as it is (the input box is not drawn yet, but not for long enough to say).
 */
export function terminalNotice(s: {
  running: boolean;
  /** The card asks for an answer and draws no buttons for it. */
  waiting: boolean;
  unreadable: boolean;
  stuck: boolean;
  /** The input box is drawn, or the card shows the question itself. */
  answerable: boolean;
}): boolean | null {
  if (s.waiting || s.unreadable || s.stuck) return true;
  // A running turn has nothing to answer: a notice from before it is stale.
  return s.running || s.answerable ? false : null;
}
