import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "../tests/frontend/e2e",
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: 45_000,
  reporter: "list",
  outputDir: "../test-results/desktop",
  preserveOutput: "failures-only",
  use: { trace: "off", screenshot: "off", video: "off" },
});
