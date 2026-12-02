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
  const m = pathWithLoc.match(/^(.*):(\d+)(?::(\d+))?$/);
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
    !new RegExp(String.raw`\.${FILE_EXT}$`, "i").test(path.split("/").pop() || "")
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

/**
 * LinkComputer-style match without URL validation, so filesystem paths work.
 */
class FilePathLinkProvider implements ILinkProvider {
  constructor(
    private readonly terminal: Terminal,
    private readonly activate: (event: MouseEvent, text: string) => void
  ) {}

  provideLinks(
    bufferLineNumber: number,
    callback: (links: ILink[] | undefined) => void
  ): void {
    const line = this.terminal.buffer.active.getLine(bufferLineNumber - 1);
    if (!line) {
      callback(undefined);
      return;
    }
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
    const rex = new RegExp(FILE_PATH_REGEX.source, "g");
    const links: ILink[] = [];
    let match: RegExpExecArray | null;
    while ((match = rex.exec(text))) {
      // Relative branch uses a capture group — prefer it when present.
      const matched = (match[1] ? match[1] : match[0]).trim();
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

      // xterm ranges are 1-based, inclusive, in cells.
      const startX = cols[startIdx]! + 1;
      const endX = cols[endIdx]! + widths[endIdx]!;

      links.push({
        range: {
          start: { x: startX, y: bufferLineNumber },
          end: { x: endX, y: bufferLineNumber },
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
