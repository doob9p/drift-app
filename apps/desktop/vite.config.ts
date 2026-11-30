import { defineConfig } from "vite";
import electron from "vite-plugin-electron/simple";
import path from "node:path";

export default defineConfig({
  root: path.resolve(__dirname),
  // Electron loads the renderer via file:// — absolute /asset paths break.
  base: "./",
  resolve: {
    alias: {
      "@drift/core": path.resolve(__dirname, "../../packages/core/src"),
      "@drift/host-local": path.resolve(
        __dirname,
        "../../packages/host-local/src"
      ),
      "@drift/host-ssh": path.resolve(
        __dirname,
        "../../packages/host-ssh/src"
      ),
      "@drift/agent-cursor": path.resolve(
        __dirname,
        "../../packages/agent-cursor/src"
      ),
    },
  },
  plugins: [
    electron({
      main: {
        entry: "electron/main.ts",
        vite: {
          build: {
            outDir: "dist-electron",
            rollupOptions: {
              external: [
                "electron",
                // ws(socket.io-client 의 하위 의존성)가 선택적으로 require 한다. 번들에 넣으면 해석 실패 → 외부로 둔다
                "bufferutil",
                "utf-8-validate",
                "electron-updater",
                "node-pty",
                "@cursor/sdk",
                "node:sqlite",
                /^node:/,
              ],
            },
          },
          resolve: {
            alias: {
              "@drift/core": path.resolve(
                __dirname,
                "../../packages/core/src"
              ),
              "@drift/host-local": path.resolve(
                __dirname,
                "../../packages/host-local/src"
              ),
              "@drift/host-ssh": path.resolve(
                __dirname,
                "../../packages/host-ssh/src"
              ),
              "@drift/agent-cursor": path.resolve(
                __dirname,
                "../../packages/agent-cursor/src"
              ),
            },
          },
        },
      },
      preload: {
        input: "electron/preload.ts",
        vite: {
          build: {
            outDir: "dist-electron",
            rollupOptions: {
              external: ["electron"],
            },
          },
        },
      },
      renderer: {},
    }),
  ],
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
  },
});
