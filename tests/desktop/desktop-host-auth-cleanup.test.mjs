import assert from "node:assert/strict";
import { AsyncEntry } from "@napi-rs/keyring";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DesktopBridge } from "../../dist/desktop/bridge.js";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";

for (const throughBridge of [false, true]) {
  test(`real host aborts late login before stalled cleanup, bridge=${throughBridge}`, async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "desktop-host-auth-cleanup-")));
    t.after(() => rm(root, { recursive: true, force: true }));
    const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("Network forbidden"); });
    const native = ["getPassword", "setPassword", "deletePassword"].map((method) =>
      t.mock.method(AsyncEntry.prototype, method, async () => { throw new Error("Native credentials forbidden"); }));
    const runtime = await createDesktopRuntime(root, { configPath: join(root, "config.json"), profileName: "auth-cleanup-fixture" });
    const local = desktopLocalControls(runtime);
    const bridge = new DesktopBridge(runtime, () => {}, local);
    const cleanup = Promise.withResolvers();
    const prompt = Promise.withResolvers();
    const entered = Promise.withResolvers();
    const originalClose = local.settings.close.bind(local.settings);
    let reentrant;
    local.settings.close = () => { reentrant = local.close(); return cleanup.promise; };
    local.requestSecret = (signal) => { entered.resolve(signal); return prompt.promise; };
    const login = local.loginApiKey("gemini");
    const signal = await entered.promise;
    let closing;
    try {
      closing = throughBridge ? bridge.close() : local.close();
      assert.equal(signal.aborted, true, "auth revocation must not await owned cleanup");
      assert.equal(local.close(), reentrant, "host publishes cleanup ownership before callbacks");
      prompt.resolve("synthetic-late-secret");
      assert.equal(await login, false);
      for (const operation of native) assert.equal(operation.mock.callCount(), 0);
      assert.equal(network.mock.callCount(), 0);
    } finally {
      // Also release both waits on the old buggy source so a RED result cannot hang.
      prompt.resolve(undefined);
      cleanup.resolve();
      await login.catch(() => {});
      await closing;
      await originalClose();
      await bridge.close();
    }
  });
}
