import type { IconNode } from "lucide";
import {
  Archive,
  BookOpen,
  Boxes,
  Braces,
  Cog,
  Container,
  Database,
  File,
  FileText,
  FlaskConical,
  Film,
  Fingerprint,
  GitBranch,
  Globe,
  Hash,
  Image,
  KeyRound,
  Layers,
  Lock,
  Music,
  Package,
  Palette,
  Settings,
  Table2,
  Terminal,
  Type,
  Code,
} from "lucide";

/**
 * Drift file/folder icons: a soft tinted tile with a tinted glyph (or a 2-letter
 * mark for the main languages). Muted hues so a long tree stays calm on dark.
 */

type Tone =
  | "blue"
  | "teal"
  | "green"
  | "lime"
  | "yellow"
  | "orange"
  | "red"
  | "pink"
  | "purple"
  | "indigo"
  | "gray";

const TONE: Record<Tone, string> = {
  blue: "#5b9bd5",
  teal: "#4db6ac",
  green: "#6bbf7a",
  lime: "#a8c256",
  yellow: "#d9b44a",
  orange: "#e08e4f",
  red: "#e06c6c",
  pink: "#d780b0",
  purple: "#a384e0",
  indigo: "#7c8ae6",
  gray: "#8b95a1",
};

type Mark = { glyph: IconNode } | { text: string };
type Spec = { tone: Tone } & Mark;

const code = (tone: Tone, text: string): Spec => ({ tone, text });
const glyph = (tone: Tone, g: IconNode): Spec => ({ tone, glyph: g });

const BY_EXT: Record<string, Spec> = {
  // languages
  ts: code("blue", "TS"),
  tsx: code("blue", "TS"),
  mts: code("blue", "TS"),
  cts: code("blue", "TS"),
  js: code("yellow", "JS"),
  jsx: code("yellow", "JS"),
  mjs: code("yellow", "JS"),
  cjs: code("yellow", "JS"),
  py: code("teal", "PY"),
  go: code("teal", "GO"),
  rs: code("orange", "RS"),
  rb: code("red", "RB"),
  php: code("indigo", "PH"),
  java: code("orange", "JV"),
  kt: code("purple", "KT"),
  swift: code("orange", "SW"),
  c: code("blue", "C"),
  h: code("blue", "H"),
  cpp: code("blue", "C+"),
  cc: code("blue", "C+"),
  hpp: code("blue", "H+"),
  cs: code("green", "C#"),
  lua: code("indigo", "LU"),
  vue: code("green", "VU"),
  svelte: code("orange", "SV"),
  sql: glyph("purple", Database),
  sh: glyph("green", Terminal),
  bash: glyph("green", Terminal),
  zsh: glyph("green", Terminal),
  fish: glyph("green", Terminal),
  ps1: glyph("blue", Terminal),
  bat: glyph("green", Terminal),
  // markup / style
  html: glyph("orange", Globe),
  htm: glyph("orange", Globe),
  css: glyph("indigo", Hash),
  scss: glyph("pink", Hash),
  sass: glyph("pink", Hash),
  less: glyph("indigo", Hash),
  // data / config
  json: glyph("yellow", Braces),
  jsonc: glyph("yellow", Braces),
  json5: glyph("yellow", Braces),
  yml: glyph("red", Settings),
  yaml: glyph("red", Settings),
  toml: glyph("gray", Settings),
  ini: glyph("gray", Settings),
  conf: glyph("gray", Settings),
  xml: glyph("orange", Code),
  csv: glyph("green", Table2),
  tsv: glyph("green", Table2),
  xlsx: glyph("green", Table2),
  env: glyph("yellow", KeyRound),
  lock: glyph("gray", Lock),
  // docs
  md: glyph("blue", BookOpen),
  mdx: glyph("blue", BookOpen),
  txt: glyph("gray", FileText),
  log: glyph("gray", FileText),
  pdf: glyph("red", FileText),
  doc: glyph("blue", FileText),
  docx: glyph("blue", FileText),
  rtf: glyph("gray", FileText),
  // media
  png: glyph("pink", Image),
  jpg: glyph("pink", Image),
  jpeg: glyph("pink", Image),
  gif: glyph("pink", Image),
  webp: glyph("pink", Image),
  avif: glyph("pink", Image),
  bmp: glyph("pink", Image),
  ico: glyph("pink", Image),
  icns: glyph("pink", Image),
  svg: glyph("orange", Palette),
  mp4: glyph("purple", Film),
  mov: glyph("purple", Film),
  webm: glyph("purple", Film),
  mkv: glyph("purple", Film),
  mp3: glyph("teal", Music),
  wav: glyph("teal", Music),
  m4a: glyph("teal", Music),
  flac: glyph("teal", Music),
  ogg: glyph("teal", Music),
  ttf: glyph("gray", Type),
  otf: glyph("gray", Type),
  woff: glyph("gray", Type),
  woff2: glyph("gray", Type),
  // archives / binaries
  zip: glyph("lime", Archive),
  tar: glyph("lime", Archive),
  gz: glyph("lime", Archive),
  tgz: glyph("lime", Archive),
  rar: glyph("lime", Archive),
  "7z": glyph("lime", Archive),
  dmg: glyph("lime", Package),
  pkg: glyph("lime", Package),
  exe: glyph("gray", Cog),
  node: glyph("gray", Cog),
  wasm: glyph("indigo", Cog),
  pem: glyph("yellow", Fingerprint),
  key: glyph("yellow", Fingerprint),
};

const BY_NAME: Record<string, Spec> = {
  "package.json": glyph("green", Package),
  "package-lock.json": glyph("gray", Lock),
  "pnpm-lock.yaml": glyph("gray", Lock),
  "yarn.lock": glyph("gray", Lock),
  "bun.lockb": glyph("gray", Lock),
  "cargo.lock": glyph("gray", Lock),
  "tsconfig.json": glyph("blue", Settings),
  dockerfile: glyph("blue", Container),
  "docker-compose.yml": glyph("blue", Container),
  "docker-compose.yaml": glyph("blue", Container),
  ".dockerignore": glyph("gray", Container),
  ".gitignore": glyph("orange", GitBranch),
  ".gitattributes": glyph("orange", GitBranch),
  ".gitmodules": glyph("orange", GitBranch),
  ".env": glyph("yellow", KeyRound),
  ".npmrc": glyph("red", Settings),
  ".prettierrc": glyph("pink", Settings),
  ".editorconfig": glyph("gray", Settings),
  makefile: glyph("gray", Terminal),
  license: glyph("yellow", FileText),
  "license.md": glyph("yellow", FileText),
  readme: glyph("blue", BookOpen),
  "readme.md": glyph("blue", BookOpen),
  "claude.md": glyph("orange", BookOpen),
  "agents.md": glyph("orange", BookOpen),
};

const FALLBACK: Spec = glyph("gray", File);

function specFor(name: string): Spec {
  const lower = name.toLowerCase();
  const byName = BY_NAME[lower];
  if (byName) return byName;
  if (lower.startsWith(".env")) return BY_NAME[".env"];
  if (/\.(test|spec)\.[a-z0-9]+$/.test(lower)) return glyph("green", FlaskConical);
  if (/^(vite|webpack|rollup|eslint|prettier|vitest|jest|tailwind|postcss|babel|next|nuxt|tsup)[.\w-]*\.config\./.test(lower))
    return glyph("purple", Settings);
  if (lower.endsWith(".d.ts")) return code("gray", "TS");
  const dot = lower.lastIndexOf(".");
  if (dot > 0) return BY_EXT[lower.slice(dot + 1)] ?? FALLBACK;
  return FALLBACK;
}

function glyphSvg(node: IconNode, color: string): string {
  const body = node
    .map(([tag, attrs]) => {
      const a = Object.entries(attrs)
        .map(([k, v]) => `${k}="${String(v)}"`)
        .join(" ");
      return `<${tag} ${a} />`;
    })
    .join("");
  return `<g transform="translate(12 12) scale(.58) translate(-12 -12)" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
}

function wrap(size: number, inner: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
}

export function fileIconSvg(name: string, size = 13): string {
  const spec = specFor(name);
  const color = TONE[spec.tone];
  const tile = `<rect x="2" y="2" width="20" height="20" rx="6" fill="${color}" fill-opacity=".17" />`;
  const mark =
    "text" in spec
      ? `<text x="12" y="${spec.text.length > 1 ? 15.4 : 16}" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Helvetica,Arial,sans-serif" font-size="${spec.text.length > 1 ? 9.5 : 12}" font-weight="800" letter-spacing="-.3" fill="${color}">${spec.text}</text>`
      : glyphSvg(spec.glyph, color);
  return wrap(size, tile + mark);
}

const FOLDER_BY_NAME: Record<string, Spec> = {
  src: glyph("blue", Code),
  lib: glyph("blue", Code),
  app: glyph("blue", Code),
  apps: glyph("blue", Layers),
  packages: glyph("blue", Boxes),
  components: glyph("purple", Layers),
  docs: glyph("teal", BookOpen),
  doc: glyph("teal", BookOpen),
  test: glyph("green", FlaskConical),
  tests: glyph("green", FlaskConical),
  __tests__: glyph("green", FlaskConical),
  public: glyph("pink", Image),
  assets: glyph("pink", Image),
  images: glyph("pink", Image),
  static: glyph("pink", Image),
  scripts: glyph("green", Terminal),
  bin: glyph("green", Terminal),
  config: glyph("gray", Settings),
  ".github": glyph("gray", GitBranch),
  ".git": glyph("orange", GitBranch),
  ".claude": glyph("orange", Cog),
  node_modules: glyph("gray", Package),
  dist: glyph("gray", Archive),
  build: glyph("gray", Archive),
  out: glyph("gray", Archive),
};

export function folderIconSvg(name: string, open: boolean, size = 13): string {
  const spec = FOLDER_BY_NAME[name.toLowerCase()];
  const color = spec ? TONE[spec.tone] : TONE.blue;
  const shape = open
    ? "M3 8a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H3z M3.2 11h19.4a1 1 0 0 1 .97 1.25l-1.6 6A2 2 0 0 1 20.04 20H5a2 2 0 0 1-2-2z"
    : "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";
  const body = `<path d="${shape}" fill="${color}" fill-opacity="${spec ? ".24" : ".2"}" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" />`;
  const mark = spec && "glyph" in spec && !open
    ? `<g transform="translate(12 13.2) scale(.4) translate(-12 -12)" fill="none" stroke="${color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">${spec.glyph
        .map(([tag, attrs]) => {
          const a = Object.entries(attrs)
            .map(([k, v]) => `${k}="${String(v)}"`)
            .join(" ");
          return `<${tag} ${a} />`;
        })
        .join("")}</g>`
    : "";
  return wrap(size, body + mark);
}
