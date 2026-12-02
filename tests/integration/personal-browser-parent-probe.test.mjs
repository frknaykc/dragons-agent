import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { verifyReviewHelper } from "../../scripts/stage-review-helper.mjs";

const builder = fileURLToPath(new URL("../../scripts/build-browser-parent-probe.mjs", import.meta.url));
const source = fileURLToPath(new URL("../../tests/fixtures/browser-parent-probe.c", import.meta.url));
const mac = { skip: process.platform !== "darwin" || process.arch !== "arm64", timeout: 30_000 };
const nonce = "0123456789abcdef".repeat(2);
function frame(text) {
  const payload = Buffer.from(JSON.stringify(text)), header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length); return Buffer.concat([header, payload]);
}

test("parent probe accepts a bounded nonce only; echoes no page or arbitrary user data", mac, async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "bp-wire-")); t.after(() => rm(tmp, { recursive: true, force: true }));
  const exe = join(tmp, "probe");
  const cc = spawnSync("/usr/bin/xcrun", ["clang", "-arch", "arm64", "-Wall", "-Werror", source, "-o", exe]);
  assert.equal(cc.status, 0, cc.stderr.toString());
  const send = input => spawnSync(exe, [], { input, timeout: 2000 });
  assert.deepEqual(send(frame(nonce)).stdout, frame(`parent:${nonce}`));
  for (const input of [Buffer.alloc(0), Buffer.from([255,255,255,255]), frame(nonce).subarray(0,-1), frame("G".repeat(32)), frame("https://example.org/")]) {
    const r = send(input); assert.notEqual(r.status, 0); assert.equal(r.stdout.length, 0);
  }
});

test("parent probe stages one exact extension, no page permissions, no host registration", mac, async (t) => {
  const tmp = await realpath(await mkdtemp(join(tmpdir(), "bp-stage-"))); t.after(() => rm(tmp, { recursive: true, force: true }));
  for (const browser of ["chrome", "firefox"]) {
    const root = join(tmp, browser), run = () => spawnSync(process.execPath, [builder, root, browser], { encoding: "utf8" });
    const r = run(); assert.equal(r.status, 0, r.stderr); assert.notEqual(run().status, 0);
    const ext = join(root, "extension"), dir = join(root, "native-host");
    const manifest = JSON.parse(await readFile(join(ext, "manifest.json")));
    assert.deepEqual(manifest.permissions, ["nativeMessaging"]); assert.equal(manifest.incognito, "not_allowed");
    for (const key of ["host_permissions", "background", "content_scripts", "externally_connectable", "optional_permissions"]) assert.equal(manifest[key], undefined);
    const host = JSON.parse(await readFile(join(dir, "org.dragonsagent.parent_probe.json")));
    const chromeId = Array.from(createHash("sha256").update(ext).digest().subarray(0, 16), b => String.fromCharCode(97+(b>>4),97+(b&15))).join("");
    assert.deepEqual(host.allowed_origins ?? host.allowed_extensions, browser === "chrome" ? [`chrome-extension://${chromeId}/`] : ["parent-probe@dragonsagent.org"]);
    assert.equal(host.path, join(dir, "read-review-helper")); verifyReviewHelper(dir, browser);
    const denied = spawnSync(host.path, [], { input: frame(nonce), timeout: 2000 });
    assert.ok(denied.signal === "SIGKILL" || ["EPERM", "EACCES"].includes(denied.error?.code)); assert.equal(denied.stdout?.length ?? 0, 0);
  }
});
