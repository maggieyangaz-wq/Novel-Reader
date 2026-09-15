import { fileURLToPath, URL } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { stampServiceWorker } from "./scripts/pwa-build.ts";

const OUT_DIR = "docs";

// 构建结束后给 public/sw.js 填上这次产物的预缓存清单与版本号。
function serviceWorkerManifest(): Plugin {
  return {
    name: "shiye-service-worker-manifest",
    apply: "build",
    async closeBundle() {
      const stamp = await stampServiceWorker(fileURLToPath(new URL(OUT_DIR, import.meta.url)));
      this.info(`service worker ${stamp.version} 预缓存 ${stamp.files.length} 个文件`);
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorkerManifest()],
  // Relative URLs work on both a user domain and a /repository/ project site.
  base: "./",
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  build: { outDir: OUT_DIR, emptyOutDir: true, target: "es2022" },
});
