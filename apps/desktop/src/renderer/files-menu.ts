/** What the file tree's context menu offers, its shortcuts, and names typed into the tree. */

export type FileMenuId =
  | "enter" | "open" | "newFile" | "newFolder" | "reveal" | "terminal" | "find" | "download"
  | "cut" | "copy" | "paste" | "copyPath" | "copyRelative" | "rename" | "delete" | `extra-${number}`;

export type FileMenuItem = { id: FileMenuId; label?: string; danger?: boolean; disabled?: boolean };
export type FileMenuEntry = FileMenuItem | "-";

export type FileMenuContext = {
  /** "root": the empty area, or the folder being shown. */
  kind: "file" | "dir" | "root";
  can: Partial<Record<"open" | "create" | "reveal" | "terminal" | "find" | "download" | "paste" | "rename" | "delete", boolean>>;
  hasClipboard: boolean;
  extras?: string[];
};

export function fileMenu({ kind, can, hasClipboard, extras = [] }: FileMenuContext): FileMenuEntry[] {
  const item = kind !== "root";
  const groups: Array<Array<FileMenuItem | false | undefined>> = [
    [
      kind === "dir" && { id: "enter" },
      kind === "file" && can.open && { id: "open" },
      can.create && { id: "newFile" },
      can.create && { id: "newFolder" },
    ],
    [can.reveal && { id: "reveal" }, can.terminal && { id: "terminal" }, can.find && { id: "find" }, item && can.download && { id: "download" }],
    [item && can.paste && { id: "cut" }, item && can.paste && { id: "copy" }, can.paste && { id: "paste", disabled: !hasClipboard }],
    [{ id: "copyPath" }, item && { id: "copyRelative" }],
    extras.map((label, i): FileMenuItem => ({ id: `extra-${i}`, label })),
    [item && can.rename && { id: "rename" }, item && can.delete && { id: "delete", danger: true }],
  ];
  const out: FileMenuEntry[] = [];
  for (const group of groups) {
    const shown = group.filter((x): x is FileMenuItem => !!x);
    if (!shown.length) continue;
    if (out.length) out.push("-");
    out.push(...shown);
  }
  return out;
}

/** Shortcut text shown beside an item. */
export function shortcutLabel(id: FileMenuId, mac: boolean): string {
  const keys: Partial<Record<FileMenuId, [string, string]>> = {
    cut: ["⌘X", "Ctrl+X"],
    copy: ["⌘C", "Ctrl+C"],
    paste: ["⌘V", "Ctrl+V"],
    copyPath: ["⌥⌘C", "Shift+Alt+C"],
    copyRelative: ["⇧⌥⌘C", "Ctrl+Shift+Alt+C"],
    rename: ["↩", "F2"],
    delete: ["⌘⌫", "Delete"],
  };
  return keys[id]?.[mac ? 0 : 1] ?? "";
}

export function shortcutFor(
  e: { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean },
  mac: boolean
): FileMenuId | null {
  const mod = mac ? e.metaKey : e.ctrlKey;
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
  // `code`, not `key`: ⌥ turns "c" into "ç".
  if (e.code === "KeyC" && e.altKey) {
    if (mac) return mod ? (e.shiftKey ? "copyRelative" : "copyPath") : null;
    return e.shiftKey ? (mod ? "copyRelative" : "copyPath") : null;
  }
  if (mod && !e.altKey && !e.shiftKey) {
    if (e.code === "KeyX") return "cut";
    if (e.code === "KeyC") return "copy";
    if (e.code === "KeyV") return "paste";
    if (mac && e.key === "Backspace") return "delete";
  }
  if (plain && e.key === (mac ? "Enter" : "F2")) return "rename";
  if (plain && !mac && e.key === "Delete") return "delete";
  return null;
}

/**
 * A name typed for a new item. It may go through folders ("ui/modal/index.tsx");
 * a trailing "/" makes a folder. Null when it cannot be used.
 */
export function parseNewName(raw: string, kind: "file" | "dir"): { rel: string; kind: "file" | "dir" } | null {
  const text = raw.trim();
  const rel = text.replace(/\/+$/, "");
  if (!rel || rel.includes("\\") || rel.split("/").some((part) => !part.trim() || part === "." || part === "..")) return null;
  return { rel, kind: text.endsWith("/") ? "dir" : kind };
}

/** A new name for an existing item: one segment. */
export function validName(raw: string): string | null {
  const name = raw.trim();
  return !name || name === "." || name === ".." || /[\\/]/.test(name) ? null : name;
}

export function relativeTo(root: string, target: string): string {
  const base = root.replace(/\/+$/, "");
  if (target === base || target === root) return ".";
  return target.startsWith(`${base}/`) ? target.slice(base.length + 1) : target;
}
