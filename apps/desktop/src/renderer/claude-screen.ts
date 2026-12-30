/** Claude Code's input box is drawn and no menu or dialog is up over it. */
export function claudeInputShown(screen: string): boolean {
  if (!/^\s*❯/m.test(screen) || /Enter to confirm|Esc to cancel/.test(screen)) return false;
  // Some dialogs spell the footer in lower case. Only the bottom rows count: a
  // reply higher up may quote the same words.
  const tail = screen.split("\n").filter((l) => l.trim()).slice(-2).join("\n");
  return !/enter to confirm|esc to cancel/i.test(tail);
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
