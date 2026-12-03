import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { saveDragonsConfig } from "../../dist/config.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";
import { createPluginManagementService } from "../../dist/plugin-management.js";
import { ReviewedPluginCatalog } from "../../dist/plugin-catalog.js";
import type { PluginManagementMutation, PluginManagementResult } from "../../dist/plugin-management-contracts.js";
import { ProviderRegistry } from "../../dist/provider/registry.js";
import type { RuntimeSession } from "../../dist/runtime.js";
import { DesktopBridge, type DesktopBridgeReply } from "../../dist/desktop/bridge.js";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";
import { enableHello, gate, pluginConsent, pluginList } from "../fixtures/plugin-management.js";
function value<T>(reply: DesktopBridgeReply): T { assert.ok(reply.ok, JSON.stringify(reply)); return reply.value as T; }
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "plugin-desktop-races-")));
  const configPath = join(root, "settings", "config.json");
  const profile = await createDragonsProfileStore({ configPath }).create("race-fixture");
  await saveDragonsConfig({ provider: "local", model: "fixture" }, profile.configPath);
  const directory = dirname(profile.configPath); const seed = createPluginManagementService(directory); await enableHello(seed); await seed.close();
  return { root, configPath, directory, profileName: profile.name,
    async bytes() { return readFile(join(directory, "plugin-enablement.json"), "utf8"); },
    async close() { await rm(root, { recursive: true, force: true }); } };
}

test("real Desktop plugin precommit reserves attachment/send; close cancels before durable commit and drains", { timeout: 10_000 }, async (t) => {
  const f = await fixture(); let providerCalls = 0;
  t.mock.method(ProviderRegistry.prototype, "createModel", () => ({ async respond() { providerCalls++; assert.fail("No provider admission during management"); } }));
  const runtime = await createDesktopRuntime(f.root, f); const local = desktopLocalControls(runtime)!; const service = local.plugins!;
  const bridge = new DesktopBridge(runtime, () => {}, local); const entered = gate(), release = gate();
  const original = service.request.bind(service);
  service.request = (request, signal, guard) => original(request, signal, async () => { entered.resolve(); await release.promise; await guard?.(); });
  try {
    const session = value<RuntimeSession>(await bridge.request({ type: "create", provider: "local" }));
    const before = await f.bytes(); const request = await pluginConsent(service, "disable");
    const pending = bridge.request({ type: "plugins", sessionId: session.id, content: JSON.stringify(request) }); await entered.promise;
    for (const command of [{ type: "create" }, { type: "resume", sessionId: session.id }, { type: "send", content: "compete" }]) {
      const result = await bridge.request(command); assert.ok(!result.ok && result.error.code === "BUSY");
    }
    const run = await runtime.sendUserInput({ sessionId: session.id, content: "direct race", profilePlugins: true });
    const events = (async () => { for await (const _event of run.events) { /* drain */ } })();
    await assert.rejects(run.result); await events; assert.equal(providerCalls, 0);
    let closed = false; const closing = bridge.close().then(() => { closed = true; });
    await new Promise((done) => setImmediate(done)); assert.equal(closed, false);
    assert.deepEqual(await service.request(pluginList), { ok: false, error: { code: "CLOSED" } });
    release.resolve(); const reply = value<PluginManagementResult>(await pending);
    assert.ok(!reply.ok && (reply.error.code === "CANCELLED" || reply.error.code === "CLOSED"));
    await closing; assert.equal(await f.bytes(), before);
    const restarted = createPluginManagementService(f.directory); const snapshot = await restarted.snapshot();
    assert.ok(snapshot.ok && snapshot.snapshot.tools.length === 1); await restarted.close();
  } finally { release.resolve(); await bridge.close(); await f.close(); }
});

for (const partialFailure of [false, true]) test(`real Desktop update close after durable revocation preserves commit truth (partialFailure=${partialFailure})`, { timeout: 10_000 }, async (t) => {
  const f = await fixture(); const entered = gate(), release = gate();
  const runtime = await createDesktopRuntime(f.root, f); const local = desktopLocalControls(runtime)!; const service = local.plugins!;
  const bridge = new DesktopBridge(runtime, () => {}, local);
  // Trusted filesystem fault seam, not a replacement service/bridge or fabricated result.
  const prototype = ReviewedPluginCatalog.prototype as unknown as { commitInstallation(request: PluginManagementMutation, bytes: Buffer): Promise<void> };
  const commit = prototype.commitInstallation;
  t.mock.method(prototype, "commitInstallation", async function(this: ReviewedPluginCatalog, request: PluginManagementMutation, bytes: Buffer) {
    if (!partialFailure) await commit.call(this, request, bytes);
    entered.resolve(); await release.promise;
    if (partialFailure) throw Error("fixture installation I/O failure after revocation");
  });
  try {
    const session = value<RuntimeSession>(await bridge.request({ type: "create", provider: "local" }));
    const before = JSON.parse(await f.bytes()) as { revision: string };
    const request = await pluginConsent(service, "update", "1.1.0");
    const pending = bridge.request({ type: "plugins", sessionId: session.id, content: JSON.stringify(request) }); await entered.promise;
    const revoked = JSON.parse(await f.bytes()) as { revision: string; enabled: unknown[] };
    assert.notEqual(revoked.revision, before.revision); assert.deepEqual(revoked.enabled, []);
    const competing = await bridge.request({ type: "send", content: "compete" }); assert.ok(!competing.ok && competing.error.code === "BUSY");
    let closed = false; const closing = bridge.close().then(() => { closed = true; });
    assert.equal(bridge.close(), bridge.close()); await new Promise((done) => setImmediate(done)); assert.equal(closed, false);
    release.resolve(); const result = value<PluginManagementResult>(await pending); await closing;
    if (partialFailure) assert.deepEqual(result, { ok: false, error: { code: "UNAVAILABLE" } });
    else assert.ok(result.ok && result.action === "update" && result.current?.version === "1.1.0");
    const manifest = JSON.parse(await readFile(join(f.directory, "plugins", "hello", "plugin.json"), "utf8")) as { version: string };
    assert.equal(manifest.version, partialFailure ? "1.0.0" : "1.1.0");
    assert.equal((JSON.parse(await f.bytes()) as { revision: string }).revision, revoked.revision);
    const restarted = createPluginManagementService(f.directory); const snapshot = await restarted.snapshot();
    assert.ok(snapshot.ok); assert.deepEqual(snapshot.snapshot.tools, []); await restarted.close();
  } finally { release.resolve(); await bridge.close(); await f.close(); }
});

test("enabled profile survives partial Desktop startup failure without leaked scheduler timers or enablement changes", async (t) => {
  const f = await fixture(); const before = await f.bytes();
  const timers = new Set<ReturnType<typeof setInterval>>(), cleared = new Set<ReturnType<typeof setInterval>>();
  const start = globalThis.setInterval, stop = globalThis.clearInterval;
  t.mock.method(globalThis, "setInterval", (callback: () => void, delay: number) => { const timer = start(callback, delay); timers.add(timer); return timer; });
  t.mock.method(globalThis, "clearInterval", (timer: ReturnType<typeof setInterval>) => { cleared.add(timer); stop(timer); });
  try {
    await assert.rejects(createDesktopRuntime(f.root, { ...f, voice: { timeoutMs: 0 } }), { code: "invalid_input" });
    assert.ok(timers.size > 0); assert.deepEqual(cleared, timers); assert.equal(await f.bytes(), before);
    const runtime = await createDesktopRuntime(f.root, f); const local = desktopLocalControls(runtime)!;
    const snapshot = await local.plugins!.snapshot(); assert.ok(snapshot.ok && snapshot.snapshot.tools.length === 1);
    await local.close!(); await runtime.dispose(); assert.deepEqual(cleared, timers);
  } finally { for (const timer of timers) stop(timer); await f.close(); }
});
