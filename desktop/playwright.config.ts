import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { electronEnvironment, geometryPattern, physicalGeometryTests, validateGeometryManifest } from "../scripts/electron-geometry-suite.mjs";

const environment = electronEnvironment(process.env.DRAGONS_E2E_ENVIRONMENT);
await validateGeometryManifest(fileURLToPath(new URL("../", import.meta.url)));
if (environment === "hosted") {
  console.error(`ELECTRON_GEOMETRY_NOT_VALIDATED: ${physicalGeometryTests.length} scenarios require same-commit physical Mac acceptance; not passed or skipped here.`);
  for (const { file, title, reason } of physicalGeometryTests) console.error(`${file}: ${title} — ${reason}`);
}

export default defineConfig({
  metadata: { environment, node: process.version, executable: process.execPath },
  testDir: "../tests/frontend/e2e",
  testMatch: "**/*.spec.ts",
  grepInvert: environment === "hosted" ? geometryPattern : undefined,
  workers: 1,
  timeout: 45_000,
  reporter: "list",
  outputDir: "../test-results/desktop",
  preserveOutput: "failures-only",
  use: { trace: "off", screenshot: "off", video: "off" },
});
