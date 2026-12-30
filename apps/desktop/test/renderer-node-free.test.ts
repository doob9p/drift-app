import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// 렌더러 번들에 Node 모듈(crypto·fs·path)이 들어가면 "require is not defined"로 앱이 시작하지 않는다.
const rendererDir = path.resolve(__dirname, "../src/renderer");
/** The phone page: a browser bundle too. */
const remoteDir = path.resolve(__dirname, "../src/remote");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("renderer stays Node-free", () => {
  it("does not value-import the @drift/core root (it re-exports Node-only modules)", () => {
    const offenders = sources(rendererDir).filter((f) =>
      /^import\s+(?!type\b)[^;]*from\s+["']@drift\/core["']/m.test(readFileSync(f, "utf8"))
    );
    expect(offenders.map((f) => path.relative(rendererDir, f))).toEqual([]);
  });

  it("does not import Node built-ins", () => {
    const offenders = [...sources(rendererDir), ...sources(remoteDir)].filter((f) =>
      /from\s+["'](node:[\w/]+|crypto|fs|fs\/promises|path|os|child_process)["']/.test(
        readFileSync(f, "utf8")
      )
    );
    expect(offenders.map((f) => path.relative(rendererDir, f))).toEqual([]);
  });
});
