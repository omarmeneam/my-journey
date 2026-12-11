import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// Tauri expects a fixed dev port and a relative base for the packaged build.
export default defineConfig({
  root: "app",
  base: "./",
  plugins: [react()],
  // Monaco ships deep ESM files that its package "exports" map hides: alias them (local only, no CDN).
  resolve: { alias: { "@monaco": fileURLToPath(new URL("../node_modules/monaco-editor/esm/vs", import.meta.url)) } },
  worker: { format: "es" },
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: "127.0.0.1" },
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
  test: { include: ["src/**/*.test.ts", "src/**/*.test.tsx"], environment: "node" },
});
