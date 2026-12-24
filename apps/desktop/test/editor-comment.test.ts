import { describe, expect, it } from "vitest";
import { EditorState, Prec } from "@codemirror/state";
import { StreamLanguage } from "@codemirror/language";
import { toggleComment } from "@codemirror/commands";
import { fallbackParser } from "../src/renderer/editor-languages";

function commented(name: string, text: string): string {
  const parser = fallbackParser(name);
  expect(parser).not.toBeNull();
  let state = EditorState.create({ doc: text, extensions: [
      StreamLanguage.define(parser!),
      // editor-pane.ts와 같은 "//" 기본값: 언어 쪽 commentTokens가 이겨야 한다.
      Prec.lowest(EditorState.languageData.of(() => [{ commentTokens: { line: "//" } }])),
    ] });
  toggleComment({ state, dispatch: (tr) => (state = tr.state) });
  return state.doc.toString();
}

describe("config file line comments", () => {
  it.each([".env", ".env.local", "prod.env", ".editorconfig", ".npmrc", ".gitignore", ".zshrc"])(
    "%s uses #",
    (name) => {
      expect(commented(name, "KEY=value")).toBe("# KEY=value");
    }
  );
});
