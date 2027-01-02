import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const supported = ["darwin-arm64", "win32-x64"].includes(`${process.platform}-${process.arch}`);

// Meeting transcripts need this native addon and the libraries beside it.
describe.runIf(supported)("whisper-cpp-node", () => {
  it("loads on this platform with the calls Drift uses", () => {
    const mod = createRequire(import.meta.url)("whisper-cpp-node");
    for (const name of ["createWhisperContext", "createVadContext", "transcribeAsync"]) {
      expect(typeof mod[name]).toBe("function");
    }
    expect(Array.isArray(mod.getGpuDevices())).toBe(true);
  });
});
