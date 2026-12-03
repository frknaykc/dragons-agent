import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { chmod, lstat, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { connect } from "node:tls";
import test from "node:test";
import { listenReviewChannel, connectReviewChannel } from "../../desktop/native-browser/review-local-channel.mjs";
import { openReadReviewHost } from "../../desktop/native-browser/read-review-host.mjs";

// Ephemeral fixture identities, never loaded from a profile, written to disk or printed.
function identity(name) {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const key = privateKey.export({ format: "pem", type: "pkcs8" });
  const cert = execFileSync("/usr/bin/openssl", ["req", "-new", "-x509", "-sha256", "-key", "/dev/stdin", "-days", "1", "-subj", `/CN=${name}`],
    { input: key, stdio: ["pipe", "pipe", "pipe"] });
  return { key, cert };
}
const mac = { skip: process.platform !== "darwin", timeout: 10_000 };
async function setup(t) {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "bc-")));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const desktop = identity("desktop"), helper = identity("helper");
  const controller = new AbortController(), { signal } = controller;
  const credentials = { ...desktop, peerCert: helper.cert };
  const owner = await listenReviewChannel({ parent, credentials, signal });
  t.after(owner.close);
  const client = { ...helper, peerCert: desktop.cert };
  return { parent, owner, client, credentials, signal, controller, connect: (creds = client) => connectReviewChannel({ path: owner.path, credentials: creds, signal }) };
}

test("mutually pinned Unix channel carries the existing one-shot review protocol and cleans up", mac, async (t) => {
  const f = await setup(t);
  assert.equal((await lstat(dirname(f.owner.path))).mode & 0o777, 0o700);
  const client = await f.connect(), port = await f.owner.accepted;
  assert.ok(port);
  const origin = "https://www.iana.org", selectionId = randomUUID();
  const review = openReadReviewHost({ port, browser: "chrome", allowedOrigins: [origin], signal: f.signal });
  const request = new Promise((resolve) => client.onMessage.addListener(resolve));
  const disconnected = new Promise((resolve) => client.onDisconnect.addListener(resolve));
  client.postMessage({ type: "selection", selectionId, origin, tabId: 4 });
  const tool = await review.tool;
  assert.equal(tool.approvalMode, "per_call");
  const pending = tool.execute({ browser: "chrome", origin, tabId: 4 }, { signal: f.signal });
  assert.deepEqual(await request, { type: "approved-read", selectionId });
  client.postMessage({ type: "read-result", selectionId, text: "Synthetic document" });
  assert.deepEqual(await pending, { ok: true, output: '{"text":"Synthetic document"}' });
  await disconnected; await f.owner.close();
  await assert.rejects(lstat(dirname(f.owner.path)), { code: "ENOENT" });
});

test("wrong Desktop pin, untrusted helper or missing client certificate admits no review host", mac, async (t) => {
  for (const side of ["desktop", "helper", "missing"]) {
    const f = await setup(t), unrelated = identity("unrelated");
    if (side === "desktop") await assert.rejects(f.connect({ ...f.client, peerCert: unrelated.cert }), /unavailable/);
    else if (side === "helper") {
      await assert.rejects(f.connect({ ...unrelated, peerCert: f.client.peerCert }), /unavailable/);
    } else {
      const socket = connect({ path: f.owner.path, ca: f.client.peerCert, servername: "desktop", ALPNProtocols: ["dragons-read-review/1"] });
      socket.on("error", () => {}); t.after(() => socket.destroy());
    }
    assert.equal(await f.owner.accepted, null); await f.owner.close();
  }
});

test("aborting an unpaired owner releases the wait and socket; shared directories cannot host pairing", mac, async (t) => {
  const f = await setup(t); f.controller.abort();
  assert.equal(await f.owner.accepted, null); await f.owner.close();
  await assert.rejects(lstat(f.owner.path), { code: "ENOENT" });
  await chmod(f.parent, 0o755);
  await assert.rejects(listenReviewChannel({ parent: f.parent, credentials: f.credentials, signal: new AbortController().signal }), /unavailable/);
});
