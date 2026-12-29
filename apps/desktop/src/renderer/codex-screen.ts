/** Footer of a Codex menu, picker or approval dialog. */
const MENU = /enter (to )?(select|confirm|continue|submit)|esc (to )?(back|go back|cancel)/i;

/** Codex's input box (›) is drawn and no menu or dialog is up over it. */
export function codexInputShown(screen: string): boolean {
  const lines = screen.split("\n").filter((l) => l.trim());
  return lines.some((l) => /^\s*›/.test(l)) && !MENU.test(lines.slice(-4).join("\n"));
}
