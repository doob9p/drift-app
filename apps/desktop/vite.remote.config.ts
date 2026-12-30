import { defineConfig } from "vite";
import path from "node:path";

/**
 * The phone page served by electron/remote/server.ts. Built on its own so the
 * server can hand out its folder without exposing the desktop renderer.
 */
export default defineConfig({
  root: path.resolve(__dirname, "src/remote"),
  build: {
    target: "safari16",
    outDir: path.resolve(__dirname, "dist/remote"),
    emptyOutDir: true,
  },
});
