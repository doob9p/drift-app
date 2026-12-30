import { defineConfig } from "vitest/config";

// Separate from vite.config.ts so the Electron plugins don't load for unit tests.
export default defineConfig({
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
