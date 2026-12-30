import path from "node:path";
import { defineConfig } from "vitest/config";

// Separate from vite.config.ts so the Electron plugins don't load for unit tests.
export default defineConfig({
  resolve: {
    alias: {
      // Same as vite.config.ts: the package's "module" field names a missing file.
      "@xterm/headless": path.join(path.dirname(require.resolve("@xterm/headless")), "xterm-headless.mjs"),
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // Counts every source file, including the ones no test imports.
    coverage: {
      provider: "v8",
      allowExternal: true,
      include: ["**/electron/**/*.{ts,cjs}", "**/src/**/*.ts"],
      exclude: ["**/node_modules/**", "**/dist*/**", "**/test/**", "**/*.d.ts"],
      reporter: ["text-summary", "text"],
    },
  },
});
