import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyReviewHelper } from "../../scripts/stage-review-helper.mjs";

const script = fileURLToPath(new URL("../../scripts/build-personal-browser.mjs", import.meta.url));
const build = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
const origin = "https://site.example.org";
const tick = () => new Promise((resolve) => setImmediate(resolve));
function domNode() {
  const handlers = new Map();
  return { textContent: "", disabled: true, addEventListener: (name, fn) => handlers.set(name, fn),
    fire: (name, event) => handlers.get(name)?.(event) };
}
function portEvent() {
  const fns = new Set();
  return { addListener: (fn) => fns.add(fn), removeListener: (fn) => fns.delete(fn) };
}

test("unpacked manifests and shipped popup entry points: least authority, explicit gesture, no page or host command path", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "dragons-personal-extension-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const dest = join(tmp, "out");
  const result = build(dest, origin); assert.equal(result.status, 0, result.stderr);
  for (const [id, name, exitEvent] of [["chrome", "Chrome", "pagehide"], ["firefox", "Firefox", "blur"], ["safari-source", "Safari", "visibilitychange"]]) {
    const dir = join(dest, id);
    const json = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
    assert.equal(json.manifest_version, 3);
    assert.deepEqual(json.permissions, ["activeTab", "nativeMessaging"]);
    assert.equal(json.incognito, "not_allowed");
    for (const forbidden of ["host_permissions", "optional_permissions", "optional_host_permissions", "background", "content_scripts", "externally_connectable", "web_accessible_resources"]) assert.equal(json[forbidden], undefined);
    assert.equal(json.action.default_popup, "popup.html");
    assert.deepEqual((await readdir(dir)).sort(), ["extension-core.mjs", "manifest.json", "package-policy.mjs", "popup-pairing.mjs", "popup.css", "popup.html", "popup.mjs", "tab-events.mjs"]);
    const html = await readFile(join(dir, json.action.default_popup), "utf8");
    const entry = /<script type="module" src="([^"]+)"><\/script>/.exec(html)[1];
    const elements = new Map([...html.matchAll(/id="(\w+)"/g)].map((m) => [m[1], domNode()]));
    const frames = [], ports = [];
    const tab = { id: 4, windowId: 3, active: true, incognito: false, url: `${origin}/private-path`, title: "private-title" };
    const api = {
      tabs: { query: async () => [tab], get: async () => tab, onActivated: portEvent(), onUpdated: portEvent(), onRemoved: portEvent() },
      windows: { get: async () => ({ focused: true }), onFocusChanged: portEvent() },
      runtime: { connectNative(host) {
        ports.push(host);
        return { onDisconnect: portEvent(), onMessage: portEvent(), postMessage: (frame) => frames.push(frame), disconnect() {} };
      } },
    };
    const globals = { document: { ...domNode(), getElementById: (key) => elements.get(key) }, window: domNode(), [id === "chrome" ? "chrome" : "browser"]: api };
    const prior = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
    try {
      Object.assign(globalThis, globals);
      await import(pathToFileURL(join(dir, entry)));
      await tick();
      assert.match(elements.get("browser").textContent, new RegExp(name));
      assert.equal(elements.get("select").disabled, false);
      assert.equal(elements.get("target").textContent, `${origin} · tab 4 · window 3`);
      elements.get("select").fire("click", { isTrusted: false });
      await tick(); assert.deepEqual(ports, []);
      elements.get("select").fire("click", { isTrusted: true });
      await tick();
      assert.deepEqual(ports, ["org.dragonsagent.personal_browser"]);
      assert.deepEqual(frames, [{ type: "selection", browser: name.toLowerCase(), tabId: tab.id, origin }]);
      if (exitEvent === "visibilitychange") { globals.document.hidden = true; globals.document.fire(exitEvent); }
      else globals.window.fire(exitEvent);
      assert.deepEqual(frames.at(-1), { type: "revoked" });
      assert.equal(elements.get("target").textContent, "");
      assert.equal(elements.get("select").disabled, true);
    } finally {
      for (const [key, desc] of prior) { if (desc) Object.defineProperty(globalThis, key, desc); else delete globalThis[key]; }
    }
  }
});

test("builder refuses existing destination or noncanonical policy without writing packages", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "dragons-personal-extension-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  assert.notEqual(build(tmp).status, 0);
  for (const args of [[origin, origin], ["https://*.example.org"], ["https://127.0.0.1"], [`${origin}/path`]]) {
    assert.notEqual(build(join(tmp, "bad"), ...args).status, 0);
  }
  assert.deepEqual(await readdir(tmp), []);
});

test("macOS stages browser-specific parent-constrained native helpers without granting native access", { skip: process.platform !== "darwin" || process.arch !== "arm64", timeout: 30_000 }, async (t) => {
  const tmp = await realpath(await mkdtemp(join(tmpdir(), "review-stage-")));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const helper = join(tmp, "fixture helper"), dest = join(tmp, "build");
  // A script cannot carry the required embedded Mach-O signature.
  await writeFile(helper, "#!/bin/sh\nexit 1\n", { mode: 0o700 });
  const stage = (...args) => build(dest, "--read-review-dev", "--stage-native-host", ...args);
  for (const path of ["relative", join(tmp, "absent"), tmp]) assert.notEqual(stage(path, origin).status, 0);
  await symlink(helper, join(tmp, "link"));
  assert.notEqual(stage(join(tmp, "link"), origin).status, 0);
  await chmod(helper, 0o600); assert.notEqual(stage(helper, origin).status, 0);
  await chmod(helper, 0o700);
  assert.notEqual(stage(helper, origin).status, 0);
  assert.notEqual(build(dest, "--stage-native-host", helper, origin).status, 0);
  await assert.rejects(readdir(dest), { code: "ENOENT" });
  const cc = spawnSync("/usr/bin/xcrun", ["clang", "-arch", "arm64", "-mmacosx-version-min=13.3", "-x", "c", "-", "-o", helper],
    { input: '#include <stdio.h>\nint main(void) { puts("fixture entered main"); return 0; }', encoding: "utf8" });
  assert.equal(cc.status, 0, cc.stderr);
  const original = await readFile(helper);
  assert.equal(spawnSync(helper, [], { encoding: "utf8" }).stdout.trim(), "fixture entered main");
  const result = stage(helper, origin);
  if (result.status !== 0) {
    await assert.rejects(readdir(dest), { code: "ENOENT" });
    assert.deepEqual(await readFile(helper), original);
  }
  assert.equal(result.status, 0, result.stderr);
  const name = "org.dragonsagent.read_review_dev";
  for (const browser of ["chrome", "firefox"]) {
    const extDir = join(dest, browser);
    const extension = JSON.parse(await readFile(join(extDir, "manifest.json")));
    assert.deepEqual(extension.permissions, ["activeTab", "scripting"]);
    const manifest = JSON.parse(await readFile(join(dest, "native-host", browser, `${name}.json`)));
    const hash = createHash("sha256").update(extDir).digest().subarray(0, 16);
    const chromeId = Array.from(hash, (b) => String.fromCharCode(97 + (b >> 4), 97 + (b & 15))).join("");
    const staged = join(dest, "native-host", browser, "read-review-helper");
    assert.deepEqual(manifest, { name, description: "Dragons read review (development only)", path: staged, type: "stdio",
      ...(browser === "chrome" ? { allowed_origins: [`chrome-extension://${chromeId}/`] } : { allowed_extensions: [extension.browser_specific_settings.gecko.id] }) });
    assert.equal(spawnSync("/usr/bin/codesign", ["--verify", "--strict", staged]).status, 0);
    const attempt = spawnSync(staged, [], { encoding: "utf8", timeout: 3000 });
    assert.equal(attempt.stdout ?? "", "");
    assert.ok(attempt.signal === "SIGKILL" || attempt.error?.code === "EPERM" || attempt.error?.code === "EACCES", `unexpected launch outcome: ${attempt.status}/${attempt.signal}/${attempt.error?.code}`);
    const dir = join(dest, "native-host", browser);
    assert.throws(() => verifyReviewHelper(dir, browser === "chrome" ? "firefox" : "chrome"), /signed browser parent constraint/);
    // A valid signature and the original adjacent plist are insufficient without the signed parent slot.
    const resign = spawnSync("/usr/bin/codesign", ["--force", "--sign", "-", "--timestamp=none", staged], { encoding: "utf8" });
    assert.equal(resign.status, 0, resign.stderr);
    assert.throws(() => verifyReviewHelper(dir, browser), /signed browser parent constraint/);
  }
  assert.deepEqual(await readFile(helper), original);
  assert.deepEqual((await readdir(join(dest, "native-host"))).sort(), ["chrome", "firefox"]);
});

test("a signing failure publishes no package and preserves the input and existing destinations", { skip: process.platform !== "darwin" || process.arch !== "arm64" }, async (t) => {
  const tmp = await realpath(await mkdtemp(join(tmpdir(), "review-sign-failure-")));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const input = join(tmp, "incomplete"), dest = join(tmp, "output"), bytes = Buffer.alloc(32);
  bytes.writeUInt32LE(0xfeedfacf); bytes.writeUInt32LE(0x0100000c, 4); bytes.writeUInt32LE(2, 12);
  await writeFile(input, bytes, { mode: 0o700 });
  const result = build(dest, "--read-review-dev", "--stage-native-host", input, origin);
  assert.notEqual(result.status, 0);
  assert.deepEqual(await readdir(tmp), ["incomplete"]);
  const existing = build(tmp, "--read-review-dev", "--stage-native-host", input, origin);
  assert.notEqual(existing.status, 0);
  assert.deepEqual(await readdir(tmp), ["incomplete"]);
  assert.deepEqual(await readFile(input), bytes);
});
