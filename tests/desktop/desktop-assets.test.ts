import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("Desktop package includes only fixed UI bundles and preserves isolated secret-dialog assets", async () => {
  const config = JSON.parse(await readFile(new URL("../../electron-builder.json", import.meta.url), "utf8")) as { files: string[]; extraMetadata: { main: string } };
  assert.equal(config.extraMetadata.main, "desktop/main.mjs");
  assert.deepEqual(config.files.filter((entry) => entry.startsWith("desktop/")).sort(), [
    "desktop/main.mjs", "desktop/preload.cjs",
    "desktop/ui/index.html", "desktop/ui/renderer.js", "desktop/ui/style.css",
    "desktop/secret-prompt.mjs", "desktop/secret-preload.cjs", "desktop/secret.html", "desktop/secret.js",
    "desktop/style.css", "desktop/icon.png", "desktop/chrome-pairing.mjs",
  ].sort());
  assert.equal(config.files.includes("desktop/index.html"), false);
  assert.equal(config.files.includes("desktop/renderer.js"), false);
  const secret = await readFile(new URL("../../desktop/secret.html", import.meta.url), "utf8");
  assert.match(secret, /href="style\.css"/);
});
