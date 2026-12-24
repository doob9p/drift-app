import type { StreamParser } from "@codemirror/language";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { toml } from "@codemirror/legacy-modes/mode/toml";

// legacy properties 모드에는 commentTokens가 없어 Cmd+/가 "//"로 주석을 단다.
const hashProperties: StreamParser<unknown> = {
  ...properties,
  languageData: { ...properties.languageData, commentTokens: { line: "#" } },
};

// language-data가 파일명으로 못 찾는 설정 파일들을 직접 매핑한다.
export function fallbackParser(name: string): StreamParser<unknown> | null {
  const n = name.toLowerCase();
  if (n === ".env" || n.startsWith(".env.") || n.endsWith(".env")) return hashProperties;
  if (
    n === ".editorconfig" ||
    n === ".gitconfig" ||
    n === ".npmrc" ||
    n === ".prettierrc" ||
    n === ".gitattributes"
  )
    return hashProperties;
  if (
    /^\.(zsh|bash)(rc|_profile|_aliases)$/.test(n) ||
    n === ".profile" ||
    n === ".zshenv" ||
    n === ".zprofile" ||
    n.endsWith(".zsh")
  )
    return shell;
  if (n === ".gitignore" || n === ".dockerignore" || n === ".npmignore") return shell;
  if (n === "cargo.lock" || n === "poetry.lock") return toml;
  return null;
}
