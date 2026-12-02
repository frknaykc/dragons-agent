// Offline/manual acceptance only. No personal profile lookup, registration or browser startup.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readReviewExecutable, stageReviewHelper } from "./stage-review-helper.mjs";

const [out, browser, ...extra] = process.argv.slice(2);
if (!out || !["chrome", "firefox"].includes(browser) || extra.length || process.platform !== "darwin" || process.arch !== "arm64") {
  throw new Error("Usage on macOS arm64: node scripts/build-browser-parent-probe.mjs NEW_DIRECTORY chrome|firefox");
}
const root = resolve(out), fixture = file => new URL(`../tests/fixtures/browser-parent-probe.${file}`, import.meta.url);
await mkdir(root, { mode: 0o700 });
try {
  const canonical = await realpath(root), ext = join(canonical, "extension"), dir = join(canonical, "native-host"), exe = join(canonical, "probe-input");
  await mkdir(ext); await mkdir(dir);
  execFileSync("/usr/bin/xcrun", ["clang", "-arch", "arm64", "-mmacosx-version-min=13.3", "-Wall", "-Werror", fileURLToPath(fixture("c")), "-o", exe], { timeout: 30_000 });
  const helper = await stageReviewHelper(dir, browser, await readReviewExecutable(exe));
  await rm(exe);
  const name = "org.dragonsagent.parent_probe", id = "parent-probe@dragonsagent.org";
  const chromeId = [...createHash("sha256").update(ext).digest("hex").slice(0, 32)].map(n => "abcdefghijklmnop"[parseInt(n, 16)]).join("");
  const host = { name, description: "Dragons manual browser launch check", type: "stdio", path: helper,
    ...(browser === "chrome" ? { allowed_origins: [`chrome-extension://${chromeId}/`] } : { allowed_extensions: [id] }) };
  const extension = { manifest_version: 3, version: "0.1.0", name: "Dragons · Browser launch check", permissions: ["nativeMessaging"],
    incognito: "not_allowed", action: { default_popup: "probe.html" },
    ...(browser === "firefox" ? { browser_specific_settings: { gecko: { id, strict_min_version: "140.0" } } } : {}) };
  for (const suffix of ["html", "mjs"]) await copyFile(fixture(suffix), join(ext, `probe.${suffix}`));
  await writeFile(join(ext, "manifest.json"), JSON.stringify(extension, null, 2) + "\n");
  await writeFile(join(dir, `${name}.json`), JSON.stringify(host, null, 2) + "\n", { mode: 0o600 });
  console.log(`Staged ${browser} launch check in ${canonical}. Nothing registered or installed.`);
} catch (error) { await rm(root, { recursive: true, force: true }); throw error; }
