import { defineConfig } from "vitest/config";

// Separate from vite.config.ts so the Electron plugins don't load for unit tests.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
