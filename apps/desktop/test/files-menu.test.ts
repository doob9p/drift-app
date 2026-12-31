import { describe, expect, it } from "vitest";
import { fileMenu, parseNewName, relativeTo, shortcutFor, validName } from "../src/renderer/files-menu";

const all = { open: true, create: true, reveal: true, terminal: true, find: true, paste: true, rename: true, delete: true };
const ids = (kind: "file" | "dir" | "root", can = all) =>
  fileMenu({ kind, can, hasClipboard: false }).map((x) => (x === "-" ? "-" : x.id)).join(" ");

describe("file tree menu", () => {
  it("offers creating everywhere and nothing destructive on the empty area", () => {
    expect(ids("file")).toBe("open newFile newFolder - reveal terminal find - cut copy paste - copyPath copyRelative - rename delete");
    expect(ids("dir")).toContain("enter newFile newFolder");
    expect(ids("root")).toBe("newFile newFolder - reveal terminal find - paste - copyPath");
  });

  it("leaves no stray separators and greys out an empty paste", () => {
    expect(fileMenu({ kind: "root", can: {}, hasClipboard: false })).toEqual([{ id: "copyPath" }]);
    expect(fileMenu({ kind: "root", can: { paste: true }, hasClipboard: false })[0]).toEqual({ id: "paste", disabled: true });
  });

  it("reads typed names", () => {
    expect(parseNewName(" ui/modal/index.tsx ", "file")).toEqual({ rel: "ui/modal/index.tsx", kind: "file" });
    expect(parseNewName("ui/", "file")).toEqual({ rel: "ui", kind: "dir" });
    for (const bad of ["", "/", "/etc/x", "../x", "a//b", "a\\b"]) expect(parseNewName(bad, "file")).toBeNull();
    expect(validName("a/b")).toBeNull();
    expect(validName(" b.ts ")).toBe("b.ts");
    expect(relativeTo("/p", "/p/a/b")).toBe("a/b");
    expect(relativeTo("/p", "/p")).toBe(".");
  });

  it("matches the shortcuts shown", () => {
    const key = (code: string, k: string, m: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({
      code, key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...m,
    });
    expect(shortcutFor(key("KeyC", "c", { metaKey: true }), true)).toBe("copy");
    expect(shortcutFor(key("KeyC", "ç", { metaKey: true, altKey: true }), true)).toBe("copyPath");
    expect(shortcutFor(key("Backspace", "Backspace", { metaKey: true }), true)).toBe("delete");
    expect(shortcutFor(key("Backspace", "Backspace"), true)).toBeNull();
    expect(shortcutFor(key("Enter", "Enter"), true)).toBe("rename");
    expect(shortcutFor(key("Enter", "Enter"), false)).toBeNull();
  });
});
