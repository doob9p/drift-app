/**
 * The documents open on the board, for a paired phone to read. A phone names a
 * card, never a path: only what is on the board can be read, and nothing is written.
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { RemoteDoc, RemoteDocKind } from "../../src/shared/remote-core";
import { decodeText } from "../text-encoding";

const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_FILE_BYTES = 30 * 1024 * 1024;
/** A phone reads a PDF in pieces, so it may be far bigger than the rest. */
const MAX_PDF_BYTES = 500 * 1024 * 1024;

const IMAGES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

type Card = { id?: unknown; kind?: unknown; title?: unknown; path?: unknown; noteId?: unknown; remote?: unknown };
type Entry = RemoteDoc & { path?: string; noteId?: string };

export type RemoteDocsDeps = {
  /** The saved board, as the renderer last wrote it. */
  board: () => Promise<unknown>;
  note: (id: string) => Promise<{ body: string } | null>;
};

/** `file`: sent from disk, whole or in the range the phone asked for. */
export type RemoteDocFile = { type: string; data: Buffer } | { type: string; file: string; size: number };

function kindOf(file: string): RemoteDocKind {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".pdf") return "pdf";
  if (IMAGES[ext]) return "image";
  if (/^\.(xlsx|xlsm|xls|csv|tsv)$/.test(ext)) return "sheet";
  return ext === ".md" || ext === ".markdown" ? "markdown" : "text";
}

export function createRemoteDocs(deps: RemoteDocsDeps) {
  async function entries(): Promise<Entry[]> {
    const board = (await deps.board()) as { cards?: unknown } | null;
    const cards = Array.isArray(board?.cards) ? (board.cards as Card[]) : [];
    return cards.flatMap((c): Entry[] => {
      if (!c || typeof c.id !== "string") return [];
      const title = typeof c.title === "string" ? c.title : "";
      if (c.kind === "journal" && typeof c.noteId === "string") {
        return [{ id: c.id, title: title || "Memo", name: "", kind: "markdown", noteId: c.noteId }];
      }
      if (c.kind !== "pdf" && c.kind !== "sheet" && c.kind !== "artifact") return [];
      // A path on an SSH server must never be read from this Mac.
      if (typeof c.path !== "string" || !path.isAbsolute(c.path) || c.remote) return [];
      const name = path.basename(c.path);
      return [{ id: c.id, title: title || name, name, kind: kindOf(c.path), path: c.path }];
    });
  }

  return {
    async list(): Promise<RemoteDoc[]> {
      return (await entries()).map(({ id, title, name, kind }) => ({ id, title, name, kind }));
    },

    async read(id: string): Promise<RemoteDocFile | { error: "no_doc" | "too_big" | "unreadable" }> {
      const doc = (await entries()).find((d) => d.id === id);
      if (!doc) return { error: "no_doc" };
      const textual = doc.kind === "text" || doc.kind === "markdown";
      const plain = (text: string) => ({ type: "text/plain; charset=utf-8", data: Buffer.from(text, "utf8") });
      try {
        if (doc.noteId) {
          const note = await deps.note(doc.noteId);
          return note ? plain(note.body) : { error: "unreadable" };
        }
        const info = await stat(doc.path!);
        if (!info.isFile()) return { error: "unreadable" };
        if (doc.kind === "pdf") {
          if (info.size > MAX_PDF_BYTES) return { error: "too_big" };
          return { type: "application/pdf", file: doc.path!, size: info.size };
        }
        if (info.size > (textual ? MAX_TEXT_BYTES : MAX_FILE_BYTES)) return { error: "too_big" };
        const data = await readFile(doc.path!);
        if (textual) {
          const decoded = decodeText(data);
          return "binary" in decoded ? { error: "unreadable" } : plain(decoded.text);
        }
        const type = doc.kind === "image" ? IMAGES[path.extname(doc.path!).toLowerCase()]! : "application/octet-stream";
        return { type, data };
      } catch {
        return { error: "unreadable" };
      }
    },
  };
}

export type RemoteDocs = ReturnType<typeof createRemoteDocs>;
