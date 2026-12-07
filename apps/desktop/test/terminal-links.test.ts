import { describe, expect, it } from "vitest";
import type { ILink, Terminal } from "@xterm/xterm";
import {
  FilePathLinkProvider,
  joinFsPath,
  parseTerminalLinkText,
} from "../src/renderer/terminal-links";

describe("parseTerminalLinkText", () => {
  it("keeps http urls and strips trailing punctuation", () => {
    expect(parseTerminalLinkText("https://example.com/a).")).toEqual({
      kind: "url",
      href: "https://example.com/a",
    });
  });

  it("parses absolute paths with line and column", () => {
    expect(parseTerminalLinkText("/Users/me/app/src/main.ts:12:3")).toEqual({
      kind: "path",
      path: "/Users/me/app/src/main.ts",
      line: 12,
      column: 3,
      relative: false,
    });
  });

  it("does not eat a Windows drive letter as a line number", () => {
    const r = parseTerminalLinkText("C:\\work\\a.ts");
    expect(r).toMatchObject({ kind: "path", path: "C:\\work\\a.ts", line: undefined });
  });

  it("decodes file:// urls", () => {
    expect(parseTerminalLinkText("file:///tmp/my%20file.md")).toMatchObject({
      kind: "path",
      path: "/tmp/my file.md",
      relative: false,
    });
  });

  it("accepts relative paths with a known extension and rejects bare words", () => {
    expect(parseTerminalLinkText("src/renderer/main.ts:40")).toMatchObject({
      path: "src/renderer/main.ts",
      line: 40,
      relative: true,
    });
    expect(parseTerminalLinkText("hello")).toBeNull();
  });

  it("strips paired wrappers", () => {
    expect(parseTerminalLinkText('"/tmp/a.txt"')).toMatchObject({ path: "/tmp/a.txt" });
  });
});

describe("joinFsPath", () => {
  it("resolves . and .. against the base", () => {
    expect(joinFsPath("/a/b/c", "../d/./e.ts")).toBe("/a/b/d/e.ts");
  });
  it("returns absolute paths unchanged", () => {
    expect(joinFsPath("/a", "/x/y")).toBe("/x/y");
  });
  it("keeps a Windows drive on the base", () => {
    expect(joinFsPath("C:\\proj", "src\\a.ts")).toBe("C:/proj/src/a.ts");
  });
});

/** Minimal xterm buffer: one cell per ASCII char, rows padded to `cols`. */
function fakeTerminal(rows: { text: string; wrapped?: boolean }[], cols: number): Terminal {
  return {
    cols,
    buffer: {
      active: {
        getLine(i: number) {
          const r = rows[i];
          if (!r) return undefined;
          const padded = r.text.padEnd(cols, " ");
          return {
            length: cols,
            isWrapped: !!r.wrapped,
            getCell: (x: number) =>
              x < cols ? { getWidth: () => 1, getChars: () => padded[x]!.trim() } : undefined,
          };
        },
      },
    },
  } as unknown as Terminal;
}

function linksOn(term: Terminal, y: number): ILink[] {
  const provider = new FilePathLinkProvider(term, () => {});
  let out: ILink[] = [];
  provider.provideLinks(y, (links) => (out = links ?? []));
  return out;
}

describe("FilePathLinkProvider", () => {
  it("finds a path on a single row with 1-based cell ranges", () => {
    const term = fakeTerminal([{ text: "see /tmp/a.ts now" }], 40);
    const [link] = linksOn(term, 1);
    expect(link?.text).toBe("/tmp/a.ts");
    expect(link?.range).toEqual({ start: { x: 5, y: 1 }, end: { x: 13, y: 1 } });
  });

  it("joins a path that xterm soft-wrapped onto the next row", () => {
    const cols = 20;
    const term = fakeTerminal(
      [{ text: "x /Users/me/project/" }, { text: "src/main.ts", wrapped: true }],
      cols
    );
    for (const y of [1, 2]) {
      expect(linksOn(term, y).map((l) => l.text)).toEqual(["/Users/me/project/src/main.ts"]);
    }
  });

  it("joins a hard-wrapped, indented continuation that reaches the right edge", () => {
    const cols = 20;
    const term = fakeTerminal(
      [{ text: "x /Users/me/project/" }, { text: "  src/main.ts" }],
      cols
    );
    expect(linksOn(term, 2).map((l) => l.text)).toEqual(["/Users/me/project/src/main.ts"]);
  });

  it("does not join a row that ends short of the right edge", () => {
    const term = fakeTerminal([{ text: "x /tmp/" }, { text: "  b.ts" }], 40);
    expect(linksOn(term, 1).map((l) => l.text)).toEqual(["/tmp/"]);
  });
});
