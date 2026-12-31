import { defineConfig } from "vite";
import path from "node:path";
import { cpSync } from "node:fs";

/**
 * The phone page served by electron/remote/server.ts. Built on its own so the
 * server can hand out its folder without exposing the desktop renderer.
 */
export default defineConfig({
  root: path.resolve(__dirname, "src/remote"),
  plugins: [
    {
      // Korean PDFs that don't embed their fonts need pdf.js's CMaps.
      name: "drift-remote-pdfjs-assets",
      writeBundle(options) {
        const pdfjs = path.dirname(require.resolve("pdfjs-dist/package.json"));
        for (const dir of ["cmaps", "standard_fonts"]) {
          cpSync(path.join(pdfjs, dir), path.join(options.dir!, "pdfjs", dir), { recursive: true });
        }
      },
    },
  ],
  build: {
    target: "safari16",
    outDir: path.resolve(__dirname, "dist/remote"),
    emptyOutDir: true,
  },
});
