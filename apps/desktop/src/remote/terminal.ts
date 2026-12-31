import { Terminal } from "@xterm/xterm";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import "@xterm/xterm/css/xterm.css";
import type { RemoteScreen } from "../shared/remote-core";
import { el } from "./dom";

const MAX_FONT = 13;
const MIN_FONT = 7;

/** Read-only copy of the card's terminal at the Mac's size; input goes through the text box. */
export function terminalView() {
  const host = el("div");
  const node = el("div", { className: "scroll term" }, host);
  let term: Terminal | null = null;

  /** Smaller text first, sideways scrolling after that. */
  function fit(cols: number): void {
    if (!term || !node.clientWidth) return;
    const size = Math.floor((node.clientWidth - 8) / (cols * 0.6));
    term.options.fontSize = Math.max(MIN_FONT, Math.min(MAX_FONT, size));
  }

  const toEnd = () => (node.scrollTop = node.scrollHeight);

  return {
    node,
    screen(s: RemoteScreen): void {
      term?.dispose();
      host.replaceChildren();
      term = new Terminal({
        cols: s.cols,
        rows: s.rows,
        disableStdin: true,
        allowProposedApi: true,
        fontFamily: "Menlo, monospace",
        fontSize: MAX_FONT,
        theme: { background: "#111216" },
      });
      term.loadAddon(new Unicode11Addon());
      term.unicode.activeVersion = "11";
      term.open(host);
      fit(s.cols);
      term.write(s.data, toEnd);
    },
    out(data: string): void {
      const atEnd = node.scrollHeight - node.scrollTop - node.clientHeight < 40;
      term?.write(data, () => {
        if (atEnd) toEnd();
      });
    },
    resize(cols: number, rows: number): void {
      term?.resize(cols, rows);
      fit(cols);
    },
    dispose(): void {
      term?.dispose();
      term = null;
    },
  };
}
