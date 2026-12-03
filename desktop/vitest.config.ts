import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [react()],
  test: { environment: "jsdom", setupFiles: ["tests/frontend/jsdom-layout.ts"], include: ["tests/frontend/**/*.test.tsx"] },
});
