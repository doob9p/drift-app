// Indentation settings for the editor, resolved the way Prettier does:
// nearest .prettierrc (or package.json "prettier"), filled in from .editorconfig.
// Only data files are read — JS/TS config files are never executed.
import fs from "node:fs";
import path from "node:path";

export type IndentConfig = { useTabs?: boolean; tabWidth?: number };

function readText(file: string): string | null {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 256 * 1024) return null;
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function toWidth(v: unknown): number | undefined {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 16 ? n : undefined;
}

function fromPrettierObject(o: unknown): IndentConfig | null {
  if (!o || typeof o !== "object") return null;
  const r = o as Record<string, unknown>;
  const out: IndentConfig = {};
  if (typeof r.useTabs === "boolean") out.useTabs = r.useTabs;
  const w = toWidth(r.tabWidth);
  if (w) out.tabWidth = w;
  return out;
}

// Flat `key: value` (YAML) or `key = value` (TOML) files.
function parseFlat(text: string): IndentConfig {
  const out: IndentConfig = {};
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(useTabs|tabWidth)\s*[:=]\s*([^#\s]+)/.exec(raw);
    if (!m) continue;
    if (m[1] === "useTabs") out.useTabs = m[2] === "true";
    else {
      const w = toWidth(m[2]);
      if (w) out.tabWidth = w;
    }
  }
  return out;
}

function prettierIn(dir: string): IndentConfig | null {
  for (const name of [".prettierrc", ".prettierrc.json", ".prettierrc.json5"]) {
    const text = readText(path.join(dir, name));
    if (text == null) continue;
    try {
      return fromPrettierObject(JSON.parse(text)) ?? {};
    } catch {
      return parseFlat(text);
    }
  }
  for (const name of [".prettierrc.yaml", ".prettierrc.yml", ".prettierrc.toml"]) {
    const text = readText(path.join(dir, name));
    if (text != null) return parseFlat(text);
  }
  const pkg = readText(path.join(dir, "package.json"));
  if (pkg) {
    try {
      const parsed = JSON.parse(pkg) as { prettier?: unknown };
      if (parsed.prettier && typeof parsed.prettier === "object") {
        return fromPrettierObject(parsed.prettier);
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

// EditorConfig glob → RegExp (the subset that matters: * ** ? [..] {a,b}).
export function editorConfigGlob(glob: string): RegExp {
  let re = "";
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i++;
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else if (c === "[") {
      const end = glob.indexOf("]", i + 1);
      if (end < 0) re += "\\[";
      else {
        let body = glob.slice(i + 1, end);
        if (body.startsWith("!")) body = "^" + body.slice(1);
        re += `[${body.replace(/\\/g, "\\\\")}]`;
        i = end;
      }
    } else if (c === "{") {
      braces++;
      re += "(?:";
    } else if (c === "}" && braces > 0) {
      braces--;
      re += ")";
    } else if (c === "," && braces > 0) re += "|";
    else if (c === "\\" && i + 1 < glob.length) re += "\\" + glob[++i];
    else re += c.replace(/[.+^$()|\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

type EcSection = { glob: string; props: Record<string, string> };

export function parseEditorConfig(text: string): { root: boolean; sections: EcSection[] } {
  let root = false;
  const sections: EcSection[] = [];
  let cur: EcSection | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const sec = /^\[(.+)\]$/.exec(line);
    if (sec) {
      cur = { glob: sec[1], props: {} };
      sections.push(cur);
      continue;
    }
    const kv = /^([^=:]+?)\s*[=:]\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const val = kv[2].trim().toLowerCase();
    if (!cur) {
      if (key === "root") root = val === "true";
    } else cur.props[key] = val;
  }
  return { root, sections };
}

function sectionMatches(glob: string, relPath: string): boolean {
  const g = glob.includes("/") ? glob.replace(/^\//, "") : `**/${glob}`;
  try {
    return editorConfigGlob(g).test(relPath) || editorConfigGlob(g.replace(/^\*\*\//, "")).test(relPath);
  } catch {
    return false;
  }
}

function indentFromProps(props: Record<string, string>): IndentConfig {
  const out: IndentConfig = {};
  if (props.indent_style === "tab") out.useTabs = true;
  else if (props.indent_style === "space") out.useTabs = false;
  const tabWidth = toWidth(props.tab_width);
  const size = props.indent_size === "tab" ? tabWidth : toWidth(props.indent_size);
  const w = size ?? tabWidth;
  if (w) out.tabWidth = w;
  return out;
}

export function resolveIndentConfig(filePath: string): IndentConfig {
  const abs = path.resolve(filePath);
  let prettier: IndentConfig | null = null;
  const ec: IndentConfig = {};
  let ecDone = false;
  let dir = path.dirname(abs);
  for (let depth = 0; depth < 40; depth++) {
    if (!prettier) prettier = prettierIn(dir);
    if (!ecDone) {
      const text = readText(path.join(dir, ".editorconfig"));
      if (text != null) {
        const parsed = parseEditorConfig(text);
        const rel = path.relative(dir, abs).split(path.sep).join("/");
        // Nearer files win; later sections in a file override earlier ones.
        const merged: Record<string, string> = {};
        for (const s of parsed.sections) {
          if (sectionMatches(s.glob, rel)) Object.assign(merged, s.props);
        }
        const found = indentFromProps(merged);
        if (ec.useTabs === undefined) ec.useTabs = found.useTabs;
        if (ec.tabWidth === undefined) ec.tabWidth = found.tabWidth;
        if (parsed.root) ecDone = true;
      }
    }
    if (prettier && ecDone) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const out: IndentConfig = {
    useTabs: prettier?.useTabs ?? ec.useTabs,
    tabWidth: prettier?.tabWidth ?? ec.tabWidth,
  };
  if (out.useTabs === undefined) delete out.useTabs;
  if (out.tabWidth === undefined) delete out.tabWidth;
  return out;
}
