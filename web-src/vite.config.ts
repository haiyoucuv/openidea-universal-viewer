import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

function inlinePlyrSprite() {
  const virtualId = "virtual:plyr-sprite";
  const resolvedId = "\0" + virtualId;
  return {
    name: "inline-plyr-sprite",
    resolveId(id: string) {
      return id === virtualId ? resolvedId : null;
    },
    load(id: string) {
      if (id !== resolvedId) return null;
      const svg = readFileSync(resolve(__dirname, "node_modules/plyr/dist/plyr.svg"), "utf-8");
      return `export default ${JSON.stringify(svg)};`;
    },
  };
}

function finalizeOpenideaWeb() {
  return {
    name: "finalize-openidea-web",
    closeBundle() {
      const srcDir = resolve(__dirname, "node_modules/three/examples/jsm/libs/draco/gltf");
      const dstDir = resolve(__dirname, "../web/draco");
      if (existsSync(srcDir)) {
        mkdirSync(dstDir, { recursive: true });
        cpSync(srcDir, dstDir, { recursive: true });
        const enc = resolve(dstDir, "draco_encoder.js");
        if (existsSync(enc)) rmSync(enc);
      }
      const sqlWasmSrc = resolve(__dirname, "node_modules/sql.js/dist/sql-wasm.wasm");
      const sqlWasmDstDir = resolve(__dirname, "../web/wasm");
      if (existsSync(sqlWasmSrc)) {
        mkdirSync(sqlWasmDstDir, { recursive: true });
        cpSync(sqlWasmSrc, resolve(sqlWasmDstDir, "sql-wasm.wasm"));
      }
      const htmlPath = resolve(__dirname, "../web/index.html");
      if (existsSync(htmlPath)) {
        const html = readFileSync(htmlPath, "utf-8").replace(/ crossorigin/g, "");
        writeFileSync(htmlPath, html, "utf-8");
      }
    },
  };
}

export default defineConfig({
  base: "./",
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
  css: {
    preprocessorOptions: {
      less: {
        javascriptEnabled: true,
      },
    },
  },
  build: {
    outDir: "../web",
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/three")) return "vendor-three";
          if (id.includes("node_modules/wavesurfer") || id.includes("node_modules/music-metadata")) return "vendor-audio";
          if (id.includes("node_modules/plyr") || id.includes("node_modules/mp4box")) return "vendor-video";
          if (id.includes("node_modules/opentype")) return "vendor-font";
          if (id.includes("node_modules/fflate")) return "vendor-archive";
          if (id.includes("node_modules/sql.js")) return "vendor-sqlite";
          if (id.includes("node_modules/xlsx") || id.includes("node_modules/docx-preview") || id.includes("node_modules/jszip")) return "vendor-office";
          if (id.includes("node_modules/ag-psd") || id.includes("node_modules/lottie-web")) return "vendor-graphics";
          if (id.includes("node_modules/react")) return "vendor-react";
        },
      },
    },
  },
  plugins: [react(), inlinePlyrSprite(), finalizeOpenideaWeb()],
});
