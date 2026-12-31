/**
 * An off-screen copy of an agent card's terminal, so a phone that connects late
 * gets the current screen and not just what comes next.
 */
import { Terminal } from "@xterm/headless";
import { SerializeAddon } from "@xterm/addon-serialize";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import type { RemoteScreen } from "../../src/shared/remote-core";

const SCROLLBACK = 500;

export function createTermMirror(cols: number, rows: number) {
  const term = new Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true });
  const serialize = new SerializeAddon();
  // The addons are typed for the browser terminal; the headless one has what they use.
  term.loadAddon(serialize as never);
  term.loadAddon(new Unicode11Addon() as never);
  term.unicode.activeVersion = "11";

  return {
    write(data: string): void {
      term.write(data);
    },
    resize(c: number, r: number): void {
      term.resize(c, r);
    },
    /** The bottom screen as plain lines, after everything written so far. */
    text(): Promise<string> {
      return new Promise((resolve) => {
        term.write("", () => {
          const buf = term.buffer.active;
          let out = "";
          for (let i = 0; i < term.rows; i++) out += `${buf.getLine(buf.baseY + i)?.translateToString(true) ?? ""}\n`;
          resolve(out);
        });
      });
    },
    /** Includes everything written before this call and nothing after it. */
    snapshot(): Promise<RemoteScreen> {
      return new Promise((resolve) => {
        term.write("", () => resolve({ cols: term.cols, rows: term.rows, data: serialize.serialize() }));
      });
    },
    dispose(): void {
      term.dispose();
    },
  };
}

export type TermMirror = ReturnType<typeof createTermMirror>;
