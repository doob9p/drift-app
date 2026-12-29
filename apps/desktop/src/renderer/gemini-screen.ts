/** A boxed Gemini dialog: a radio list or its key hints. */
const DIALOG = /│.*(●\s*\d+\.|Use Enter to select|Enter to (select|confirm)|Esc to close)/;

/** Gemini's input box (> or * in YOLO mode) is drawn and no dialog is up. */
export function geminiInputShown(screen: string): boolean {
  return /^ ?[>*]\s/m.test(screen) && !DIALOG.test(screen);
}
