import { defineConfig } from "vite";
import electron from "vite-plugin-electron/simple";
import path from "node:path";
import { cpSync, createReadStream, existsSync, statSync } from "node:fs";
import type { Plugin } from "vite";

/**
 * pdf.js CJK CMaps + standard fonts, served at ./pdfjs/ (dev) and copied into
 * dist/pdfjs (build). PDFs that don't embed their Korean fonts need them.
 */
function pdfjsAssets(): Plugin {
  const src = path.dirname(require.resolve("pdfjs-dist/package.json"));
  const dirs = ["cmaps", "standard_fonts"];
  return {
    name: "drift-pdfjs-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = req.url?.match(/\/pdfjs\/(cmaps|standard_fonts)\/([^?#]+)/);
        if (!m) return next();
        const file = path.join(src, m[1]!, path.basename(decodeURIComponent(m[2]!)));
        if (!existsSync(file) || !statSync(file).isFile()) return next();
        createReadStream(file).pipe(res);
      });
    },
    writeBundle(options) {
      const out = options.dir ?? path.resolve(__dirname, "dist");
      for (const d of dirs) cpSync(path.join(src, d), path.join(out, "pdfjs", d), { recursive: true });
    },
  };
}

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
    },
  },
  plugins: [
    pdfjsAssets(),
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
                // 번들하면 node:stream interop 에서 시작 시 죽는다
                "iconv-lite",
                // web-push 의 프록시 모듈이 있을 때만 require 하는 선택 의존성(설치하지 않음)
                "kerberos",
                "node-pty",
                // 회의 녹음: 네이티브 애드온(.node)이라 번들하지 않고 런타임에 require 한다
                "pyannote-cpp-node",
                "native-audio-node",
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
              // package.json 의 module 필드가 없는 파일(lib/xterm.mjs)을 가리킨다
              "@xterm/headless": path.join(path.dirname(require.resolve("@xterm/headless")), "xterm-headless.mjs"),
              // ndarray-pixels(Node)는 sharp 네이티브를 최상위 import → 패키지 앱이 시작 시 죽는다. 스텁으로 대체
              "ndarray-pixels": path.resolve(__dirname, "electron/stubs/ndarray-pixels.ts"),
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
    // Electron ships a modern Chromium. Vite's default target (chrome87) lowers
    // `r ||= {}` in xterm's requestMode and drops the `let r` — vim's DECRQM query
    // then throws ReferenceError and freezes the terminal.
    target: "chrome130",
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
  },
});
