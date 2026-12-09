import type { ILink, ILinkProvider, Terminal } from "@xterm/xterm";
import { WebLinksAddon } from "@xterm/addon-web-links";

/** Common code / doc extensions Claude and build tools emit as paths. */
const FILE_EXT =
  "md|mdx|txt|ts|tsx|mts|cts|js|jsx|mjs|cjs|json|jsonc|css|scss|less|html|htm|vue|svelte|py|go|rs|java|kt|swift|rb|php|sql|graphql|gql|proto|toml|ya?ml|xml|svg|sh|bash|zsh|fish|env|lock|gitignore|dockerignore|editorconfig|prettierrc|eslintrc|c|cc|cpp|h|hpp|cs|fs|fsx|r|lua|zig|nim|ex|exs|erl|clj|scala|dart|ipynb";

/**
 * Absolute / home / file-URL / relative-with-ext paths, optional :line(:col).
 * Trailing punctuation is stripped when activating, not in the match.
 */
const FILE_PATH_REGEX = new RegExp(
  String.raw`(?:` +
    String.raw`file:\/\/[^\s"'<>]+` +
    String.raw`|vscode:\/\/file[^\s"'<>]+` +
    String.raw`|(?:~|\/|\.\/|\.\.\/)[^\s"'<>]+` +
    String.raw`|[A-Za-z]:[\\/][^\s"'<>]+` +
    String.raw`|(?:^|[\s(\["'])((?:[\w.@+-]+\/)+[\w.@+-]+\.(?:${FILE_EXT}))(?::\d+(?::\d+)?)?` +
    String.raw`)`,
  "g"
);

export type ParsedTerminalPath = {
  path: string;
  line?: number;
  column?: number;
  relative: boolean;
};

export type ParsedTerminalLink =
  | { kind: "url"; href: string }
  | ({ kind: "path" } & ParsedTerminalPath);

function stripWrapping(raw: string): string {
  let text = raw.trim();
  // paired wrappers
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'")) ||
    (text.startsWith("<") && text.endsWith(">")) ||
    (text.startsWith("(") && text.endsWith(")")) ||
    (text.startsWith("[") && text.endsWith("]"))
  ) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

function splitLineCol(pathWithLoc: string): {
  path: string;
  line?: number;
  column?: number;
} {
  // Windows drive `C:` must not be eaten as a line number.
  const m = pathWithLoc.match(/^(.*?):(\d+)(?::(\d+))?$/);
  if (!m || /^[A-Za-z]$/.test(m[1] || "")) {
    return { path: pathWithLoc.replace(/[.,;!?]+$/g, "") };
  }
  const path = (m[1] || pathWithLoc).replace(/[.,;!?]+$/g, "");
  const line = Number(m[2]);
  const column = m[3] != null ? Number(m[3]) : undefined;
  return {
    path,
    line: Number.isFinite(line) && line > 0 ? line : undefined,
    column:
      column != null && Number.isFinite(column) && column > 0
        ? column
        : undefined,
  };
}

function isAbsolutePath(p: string): boolean {
  return p.startsWith("/") || p.startsWith("~/") || /^[A-Za-z]:[\\/]/.test(p);
}

/** Join cwd + relative path (posix-ish; also tolerates `\` in inputs). */
export function joinFsPath(base: string, rel: string): string {
  const r = rel.replace(/\\/g, "/");
  if (isAbsolutePath(r) && !r.startsWith("~/")) return r;
  const b = base.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
  const start = r.startsWith("~/") ? r.slice(2) : r.replace(/^\.\//, "");
  const stack = b === "/" ? [] : b.split("/").filter(Boolean);
  // Keep Windows drive if present on base
  const drive = /^[A-Za-z]:/.test(b) ? stack.shift() : null;
  for (const part of start.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  if (drive) return `${drive}/${stack.join("/")}`;
  return `/${stack.join("/")}`;
}

export function parseTerminalLinkText(raw: string): ParsedTerminalLink | null {
  let text = stripWrapping(raw);
  if (!text) return null;

  if (/^https?:\/\//i.test(text)) {
    return { kind: "url", href: text.replace(/[.,;:!?)]+$/g, "") };
  }

  if (/^vscode:\/\/file/i.test(text)) {
    text = text.replace(/^vscode:\/\/file/i, "");
  }

  if (/^file:/i.test(text)) {
    try {
      const url = new URL(text);
      let pathname = decodeURIComponent(url.pathname || "");
      // file:///C:/... → /C:/... → C:/...
      if (/^\/[A-Za-z]:\//.test(pathname)) pathname = pathname.slice(1);
      const { path, line, column } = splitLineCol(pathname);
      if (!path) return null;
      return { kind: "path", path, line, column, relative: false };
    } catch {
      text = text.replace(/^file:\/\//i, "");
    }
  }

  // Capture group for relative-with-ext branch may be the whole match via group 1
  const groupRel = raw.match(
    new RegExp(
      String.raw`(?:^|[\s(\["'])((?:[\w.@+-]+\/)+[\w.@+-]+\.(?:${FILE_EXT}))(?::\d+(?::\d+)?)?`
    )
  );
  if (groupRel?.[1] && text.includes(groupRel[1]) && !isAbsolutePath(text)) {
    text = groupRel[0].replace(/^[\s(\["']/, "");
  }

  const { path, line, column } = splitLineCol(text);
  if (!path) return null;
  if (
    !isAbsolutePath(path) &&
    !path.startsWith("./") &&
    !path.startsWith("../") &&
    !new RegExp(String.raw`\.(?:${FILE_EXT})$`, "i").test(path.split("/").pop() || "")
  ) {
    // Reject bare words that aren't clearly paths.
    if (!path.includes("/")) return null;
  }
  return {
    kind: "path",
    path,
    line,
    column,
    relative: !isAbsolutePath(path),
  };
}

type RowText = {
  y: number; // 1-based buffer line
  text: string; // trailing whitespace trimmed
  cols: number[]; // cell x (0-based) for each UTF-16 unit of text
  widths: number[];
  wrapped: boolean; // xterm soft-wrap continuation of the previous row
};

const MAX_JOIN_ROWS = 6;
/** A hard-wrapped row must reach within this many cells of the right edge. */
const EDGE_SLACK = 4;
const COMPLETE_EXT_RE = new RegExp(
  String.raw`\.(?:${FILE_EXT}|png|jpe?g|gif|webp|bmp|ico|pdf|mp4|mov|webm|mp3|wav|zip|csv|log)$`,
  "i"
);

/**
 * LinkComputer-style match without URL validation, so filesystem paths work.
 * Paths that wrap onto following rows are joined: both xterm soft wraps and
 * TUI hard wraps (Claude Code breaks a long path at its own width and indents
 * the rest on the next line).
 */
export class FilePathLinkProvider implements ILinkProvider {
  constructor(
    private readonly terminal: Terminal,
    private readonly activate: (event: MouseEvent, text: string) => void
  ) {}

  private readRow(y: number): RowText | null {
    const line = this.terminal.buffer.active.getLine(y - 1);
    if (!line) return null;
    // Build the line text cell by cell, remembering which terminal column each
    // UTF-16 unit came from. Wide glyphs (Hangul, CJK, emoji) take 2 cells, so a
    // plain string index would shift the link range left by one per wide char.
    const cols: number[] = [];
    const widths: number[] = [];
    let text = "";
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x);
      if (!cell) break;
      const width = cell.getWidth();
      if (width === 0) continue; // trailing half of a wide glyph
      const chars = cell.getChars() || " ";
      for (let i = 0; i < chars.length; i++) {
        cols.push(x);
        widths.push(width);
      }
      text += chars;
    }
    text = text.replace(/\s+$/, "");
    cols.length = widths.length = text.length;
    return { y, text, cols, widths, wrapped: line.isWrapped };
  }

  /**
   * How many leading chars of `b` to skip when appending it to `a`, or -1 when
   * `b` doesn't continue a path cut off at the end of `a`.
   */
  private continuation(a: RowText, b: RowText): number {
    if (!a.text || !b.text) return -1;
    if (b.wrapped) return 0;
    const lastX = a.cols[a.text.length - 1]! + a.widths[a.text.length - 1]!;
    if (lastX < this.terminal.cols - EDGE_SLACK) return -1;
    const tail = a.text.match(/[^\s"'<>]+$/)?.[0];
    if (!tail || !/[\/\\]/.test(tail)) return -1;
    const indent = b.text.match(/^\s*/)![0].length;
    const head = b.text.slice(indent).match(/^[^\s"'<>]+/)?.[0];
    if (!head) return -1;
    // Path already looks complete and the next row starts with prose punctuation.
    if (COMPLETE_EXT_RE.test(tail) && /^[(\[{]/.test(head)) return -1;
    return indent;
  }

  provideLinks(
    bufferLineNumber: number,
    callback: (links: ILink[] | undefined) => void
  ): void {
    const row = this.readRow(bufferLineNumber);
    if (!row) {
      callback(undefined);
      return;
    }
    // Collect the run of rows joined to this one.
    const rows: { row: RowText; skip: number }[] = [{ row, skip: 0 }];
    for (let i = 0; i < MAX_JOIN_ROWS; i++) {
      const first = rows[0]!.row;
      const prev = first.y > 1 ? this.readRow(first.y - 1) : null;
      const skip = prev ? this.continuation(prev, first) : -1;
      if (!prev || skip < 0) break;
      rows[0]!.skip = skip;
      rows.unshift({ row: prev, skip: 0 });
    }
    for (let i = 0; i < MAX_JOIN_ROWS; i++) {
      const last = rows[rows.length - 1]!.row;
      const next = this.readRow(last.y + 1);
      const skip = next ? this.continuation(last, next) : -1;
      if (!next || skip < 0) break;
      rows.push({ row: next, skip });
    }

    let text = "";
    const ys: number[] = [];
    const cols: number[] = [];
    const widths: number[] = [];
    for (const { row: r, skip } of rows) {
      text += r.text.slice(skip);
      for (let i = skip; i < r.text.length; i++) {
        ys.push(r.y);
        cols.push(r.cols[i]!);
        widths.push(r.widths[i]!);
      }
    }

    const rex = new RegExp(FILE_PATH_REGEX.source, "g");
    const links: ILink[] = [];
    let match: RegExpExecArray | null;
    while ((match = rex.exec(text))) {
      // Relative branch uses a capture group — prefer it when present.
      let matched = (match[1] ? match[1] : match[0]).trim();
      // Korean particles glued to a path ("…request.md에") are not part of it.
      const cjk = matched.search(/[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7A3]/);
      if (cjk > 0 && new RegExp(String.raw`\.(?:${FILE_EXT})(?::\d+(?::\d+)?)?$`).test(matched.slice(0, cjk))) {
        matched = matched.slice(0, cjk);
      }
      if (!matched || /^https?:\/\//i.test(matched)) continue;
      // Skip if the match is only punctuation noise
      if (matched.length < 3) continue;

      // 0-based string index where the path starts.
      let startIdx = match.index;
      // When we matched a leading whitespace via non-capturing, adjust:
      if (!match[1] && /^[\s(\["']/.test(match[0]) && match[0].length > matched.length) {
        startIdx = match.index + (match[0].length - matched.length);
      }
      // For group-1 relative matches, find actual index of the path in the line
      if (match[1]) {
        const idx = text.indexOf(match[1], match.index);
        if (idx >= 0) startIdx = idx;
      }
      const endIdx = startIdx + matched.length - 1;
      if (endIdx < startIdx || cols[startIdx] == null || cols[endIdx] == null) {
        continue;
      }
      const startY = ys[startIdx]!;
      const endY = ys[endIdx]!;
      // Only report links that touch the requested row.
      if (endY < bufferLineNumber || startY > bufferLineNumber) continue;

      // xterm ranges are 1-based, inclusive, in cells.
      links.push({
        range: {
          start: { x: cols[startIdx]! + 1, y: startY },
          end: { x: cols[endIdx]! + widths[endIdx]!, y: endY },
        },
        text: matched,
        activate: this.activate,
      });
    }
    callback(links.length ? links : undefined);
  }
}

export type TerminalLinkHandlers = {
  onWebUrl: (href: string, event: MouseEvent) => void | Promise<void>;
  onPath: (text: string, event: MouseEvent) => void | Promise<void>;
};

/** Attach http(s) + filesystem path link providers to an xterm instance. */
export function attachTerminalLinkHandlers(
  term: Terminal,
  handlers: TerminalLinkHandlers
): void {
  term.loadAddon(
    new WebLinksAddon((event, uri) => {
      void handlers.onWebUrl(uri, event);
    })
  );
  term.registerLinkProvider(
    new FilePathLinkProvider(term, (event, text) => {
      void handlers.onPath(text, event);
    })
  );
}
