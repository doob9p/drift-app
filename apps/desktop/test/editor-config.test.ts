import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { editorConfigGlob, resolveIndentConfig } from "../electron/editor-config";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});
function proj(files: Record<string, string>): string {
  const d = mkdtempSync(path.join(os.tmpdir(), "drift-ec-"));
  dirs.push(d);
  for (const [rel, body] of Object.entries(files)) {
    const f = path.join(d, rel);
    mkdirSync(path.dirname(f), { recursive: true });
    writeFileSync(f, body);
  }
  return d;
}

describe("editorConfigGlob", () => {
  it("handles braces, star and globstar", () => {
    expect(editorConfigGlob("*.{ts,tsx}").test("a.tsx")).toBe(true);
    expect(editorConfigGlob("*.ts").test("src/a.ts")).toBe(false);
    expect(editorConfigGlob("src/**/*.ts").test("src/a/b.ts")).toBe(true);
  });
});

describe("resolveIndentConfig", () => {
  it("reads .prettierrc", () => {
    const d = proj({ ".prettierrc": '{"tabWidth":4,"useTabs":false}', "a.ts": "" });
    expect(resolveIndentConfig(path.join(d, "a.ts"))).toEqual({ tabWidth: 4, useTabs: false });
  });
  it("reads the package.json prettier key", () => {
    const d = proj({ "package.json": '{"prettier":{"useTabs":true}}', "a.ts": "" });
    expect(resolveIndentConfig(path.join(d, "a.ts"))).toEqual({ useTabs: true });
  });
  it("reads yaml prettier config", () => {
    const d = proj({ ".prettierrc.yaml": "tabWidth: 8\nsemi: false\n", "a.ts": "" });
    expect(resolveIndentConfig(path.join(d, "a.ts"))).toEqual({ tabWidth: 8 });
  });
  it("applies editorconfig sections and fills prettier gaps", () => {
    const d = proj({
      ".editorconfig": "root = true\n[*]\nindent_style = space\nindent_size = 4\n[Makefile]\nindent_style = tab\n",
      ".prettierrc": '{"tabWidth":2}',
      "Makefile": "",
      "a.ts": "",
    });
    expect(resolveIndentConfig(path.join(d, "a.ts"))).toEqual({ useTabs: false, tabWidth: 2 });
    expect(resolveIndentConfig(path.join(d, "Makefile")).useTabs).toBe(true);
  });
  it("indent_size = tab uses tab_width", () => {
    const d = proj({ ".editorconfig": "[*]\nindent_size = tab\ntab_width = 8\n", "a.ts": "" });
    expect(resolveIndentConfig(path.join(d, "a.ts")).tabWidth).toBe(8);
  });
  it("returns empty when nothing is configured", () => {
    const d = proj({ "a.ts": "" });
    const r = resolveIndentConfig(path.join(d, "a.ts"));
    expect(r.useTabs).toBeUndefined();
  });
});
