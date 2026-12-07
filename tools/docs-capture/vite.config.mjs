import { defineConfig } from "vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(here, "../../apps/desktop");
const pk = (p) => path.resolve(desktop, "../../packages", p, "src");
export default defineConfig({
  root: desktop,
  base: "./",
  resolve: { alias: { "@drift/core": pk("core"), "@drift/host-local": pk("host-local"), "@drift/host-ssh": pk("host-ssh") } },
  server: { port: 5199, fs: { strict: false } },
  plugins: [{
    name: "inject-stub",
    transformIndexHtml: () => [{ tag: "script", attrs: { src: "/@fs" + path.resolve(here, "stub.js") }, injectTo: "head-prepend" }],
  }],
});
