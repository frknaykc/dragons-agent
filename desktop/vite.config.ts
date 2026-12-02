import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  resolve: { tsconfigPaths: true },
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "ui",
    emptyOutDir: true,
    target: "es2022",
    cssCodeSplit: false,
    modulePreload: false,
    // The trusted host allowlists exactly these three local assets, not a directory.
    rolldownOptions: {
      output: {
        codeSplitting: false,
        entryFileNames: "renderer.js",
        assetFileNames: "[name][extname]",
      },
    },
  },
});
