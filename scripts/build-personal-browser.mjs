import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, realpath, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { readReviewExecutable, stageReviewHelper } from "./stage-review-helper.mjs";
import { originOf } from "../desktop/personal-browser/extension-core.mjs";

// Build unpacked development packages only; never discover browser profiles, register a
// host, install a package or overwrite an existing directory. No dependencies or network.
const [out, ...args] = process.argv.slice(2);
const review = args[0] === "--read-review-dev";
const stage = review && args[1] === "--stage-native-host";
const helper = stage ? args[2] : undefined;
const origins = stage ? args.slice(3) : review ? args.slice(1) : args;
if (!out || origins.length > 16 || new Set(origins).size !== origins.length || origins.some((o) => originOf(o) !== o)) {
  throw new Error("Usage: node scripts/build-personal-browser.mjs NEW_DIRECTORY [--read-review-dev [--stage-native-host ABSOLUTE_HELPER]] [EXACT_HTTPS_ORIGIN ...] (up to 16 unique canonical origins)");
}
const executable = stage ? await readReviewExecutable(helper) : undefined;
const root = resolve(out);
await mkdir(root, { mode: 0o700 });
let staging;
try {
  if (stage) {
    staging = await mkdtemp(join(root, ".native-host-"));
    for (const id of ["chrome", "firefox"]) {
      const dir = join(staging, id);
      await mkdir(dir, { mode: 0o700 });
      await stageReviewHelper(dir, id, executable);
    }
  }
  for (const [id, label] of [["chrome", "Chrome"], ["firefox", "Firefox"], ["safari", "Safari"]]) {
    if (!review || id !== "safari") await buildExtension(id, label);
  }
  if (staging) await rename(staging, join(root, "native-host"));
} catch (error) {
  if (staging) await rm(staging, { recursive: true, force: true });
  // Only remove the directory we reserved, and only while it is empty.
  await rmdir(root).catch((err) => { if (err.code !== "ENOTEMPTY" && err.code !== "EEXIST") throw err; });
  throw error;
}

async function buildExtension(id, label) {
  const dir = join(root, id === "safari" ? "safari-source" : id);
  await mkdir(dir);
  const manifest = {
    manifest_version: 3,
    name: "Dragons · Personal tab selection",
    version: "0.1.0",
    description: "Share one explicitly selected tab's origin with the local Dragons host. No page access or automation.",
    permissions: ["activeTab", "nativeMessaging"],
    incognito: "not_allowed",
    action: { default_title: "Review Dragons tab selection", default_popup: "popup.html" },
    content_security_policy: { extension_pages: "default-src 'none'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" },
  };
  if (review) {
    manifest.name = "Dragons · Read review (development only)";
    manifest.description = "Read-only approval component; disabled without an authenticated host. No native connection.";
    manifest.permissions = ["activeTab", "scripting"];
    manifest.action = { default_title: "Dragons · Salt okuma", default_popup: "review-popup.html" };
    manifest.background = id === "chrome" ? { service_worker: "review-background.mjs", type: "module" } : { scripts: ["review-background.mjs"], type: "module" };
  }
  if (id === "firefox") manifest.browser_specific_settings = { gecko: {
    id: review ? "read-review-dev@dragonsagent.org" : "personal-browser@dragonsagent.org", strict_min_version: "140.0",
  } };
  await writeFile(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(join(dir, "package-policy.mjs"),
    `export const browserId = ${JSON.stringify(id)};\nexport const browserLabel = ${JSON.stringify(label)};\nexport const allowedOrigins = Object.freeze(${JSON.stringify(origins)});\n`);
  const files = review ? ["review-popup.html", "review-popup.mjs", "review-background.mjs", "review-entry.mjs", "review-session.mjs", "review-page.mjs", "extension-core.mjs"] :
    ["popup.html", "popup.mjs", "popup-pairing.mjs", "extension-core.mjs", "tab-events.mjs"];
  for (const file of files) {
    await copyFile(new URL(`../desktop/personal-browser/${file}`, import.meta.url), join(dir, file));
  }
  await copyFile(new URL("../desktop/style.css", import.meta.url), join(dir, "popup.css"));
  if (stage) {
    const name = "org.dragonsagent.read_review_dev";
    const path = join(await realpath(root), "native-host", id, "read-review-helper");
    const host = { name, description: "Dragons read review (development only)", path, type: "stdio" };
    if (id === "chrome") {
      // Chromium GenerateIdForPath: unpacked, keyless extension loaded by this exact macOS path.
      const hex = createHash("sha256").update(await realpath(dir)).digest("hex").slice(0, 32);
      const extensionId = [...hex].map((n) => "abcdefghijklmnop"[parseInt(n, 16)]).join("");
      host.allowed_origins = [`chrome-extension://${extensionId}/`];
    } else host.allowed_extensions = [manifest.browser_specific_settings.gecko.id];

    await writeFile(join(staging, id, `${name}.json`), `${JSON.stringify(host, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  }
}
console.log(`Created ${review ? "chrome/ and firefox/ (read review development only)" : "chrome/, firefox/ and safari-source/"} in ${root}. Nothing installed.`);
