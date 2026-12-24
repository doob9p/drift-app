import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// 패키지 앱에 없는 네이티브 모듈이 main 번들 최상위에 들어가면 시작하자마자 죽는다 (0.41.0: sharp).
const mainJs = path.resolve(__dirname, "../dist-electron/main.js");

describe.runIf(existsSync(mainJs))("main bundle", () => {
  it("does not bundle sharp (pulled in by ndarray-pixels via @gltf-transform/functions)", () => {
    const src = readFileSync(mainJs, "utf8");
    expect(src).not.toContain('Could not load the "sharp" module');
    expect(src).not.toMatch(/require\(["']sharp["']\)/);
  });
});

describe("main build config", () => {
  it("replaces ndarray-pixels with the sharp-free stub", () => {
    const cfg = readFileSync(path.resolve(__dirname, "../vite.config.ts"), "utf8");
    expect(cfg).toMatch(/"ndarray-pixels":\s*path\.resolve\(__dirname,\s*"electron\/stubs\/ndarray-pixels\.ts"\)/);
  });
});
