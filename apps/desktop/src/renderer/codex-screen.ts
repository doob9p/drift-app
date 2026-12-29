/** Footer of a Codex menu, picker or approval dialog. */
const MENU = /enter (to )?(select|confirm|continue|submit)|esc (to )?(back|go back|cancel)/i;

/** Codex's input box (›) is drawn and no menu or dialog is up over it. */
export function codexInputShown(screen: string): boolean {
  const lines = screen.split("\n").filter((l) => l.trim());
  return lines.some((l) => /^\s*›/.test(l)) && !MENU.test(lines.slice(-4).join("\n"));
}

/**
 * The folder Codex asks to trust, while that screen is up with "Trust and
 * continue" selected (so Enter accepts it); null otherwise.
 */
export function codexTrustFolder(screen: string): string | null {
  const lines = screen.split("\n").map((l) => l.trim()).filter(Boolean);
  const start = lines.lastIndexOf("Folder access");
  if (start < 0 || !MENU.test(lines.slice(-2).join("\n"))) return null;
  const rest = lines.slice(start + 1);
  const ask = rest.findIndex((l) => l.startsWith("Trust this folder?"));
  if (ask < 1 || !rest.some((l) => /^›\s*1\.\s*Trust and continue$/.test(l))) return null;
  // A long path wraps over several rows.
  return rest.slice(0, ask).join("");
}
