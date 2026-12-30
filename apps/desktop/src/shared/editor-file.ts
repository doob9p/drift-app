/** What the editor exchanges with the main process when reading and saving files. */

export type EditorReadResult =
  | {
      path: string;
      kind: "text";
      content: string;
      /** Identifies the bytes on disk; sent back when saving. */
      version: string;
      encoding: string;
      bom: boolean;
      /** Saving would not give the same bytes back: open read-only. */
      lossy: boolean;
    }
  | { path: string; kind: "image"; mime: string; dataUrl: string }
  | { error: string };

export type EditorWriteOptions = {
  encoding?: string;
  bom?: boolean;
  /** `version` from the read or the last save. */
  version?: string;
  /** The user chose to overwrite (or re-create) the file. */
  force?: boolean;
};

export type EditorWriteResult =
  | { ok: true; path: string; version: string }
  | { conflict: "changed" | "deleted" }
  | { error: string };

/** `conflicts`: names that would be overwritten; nothing was touched yet. */
export type TransferResult = { ok?: true; copied?: string[]; error?: string; conflicts?: string[] };
