import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createDesktopSettingsService } from "../../dist/desktop/settings-service.js";
import { DesktopBridge } from "../../dist/desktop/bridge.js";
import { loadDragonsConfig } from "../../dist/config.js";
import { createDragonsRuntime } from "../../dist/runtime.js";
import { createSessionStore } from "../../dist/session-store.js";
import { createMemoryStore } from "../../dist/memory.js";
import { configureProfileReasoning } from "../../dist/reasoning-preferences.js";

const snapshot = (source = "live") => ({ source, scope: "private-scope", fetchedAt: new Date().toISOString(), models: [
  { id: "account-model", label: "Account model", visible: true, reasoning: ["low", "high"] },
  { id: "hidden-model", label: "Hidden", visible: false, reasoning: [] },
] });
async function fixture(t, discoverModels = async () => snapshot()) {
  const root = await mkdtemp(join(tmpdir(), "dragons-account-models-"));
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "static-model", credentialRequirement: "oauth",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false }, discoverModels,
    createModel: () => ({ respond: async () => ({ responseId: "fixture-response", text: "fixture", toolCalls: [] }) }),
  }]);
  const service = createDesktopSettingsService({ configPath: join(root, "config.json"), profileName: "default", providers });
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  return service;
}
test("account model IPC validates exact arguments, filters hidden models and returns no auth scope", async (t) => {
  const calls = [];
  const service = await fixture(t, async (options) => { calls.push(options); return snapshot(); });
  const bridge = new DesktopBridge({ dispose: async () => {} }, () => {}, { settings: service, close: () => service.close() });
  t.after(() => bridge.close());
  const result = await bridge.request({ type: "settings_models", provider: "fixture", refresh: "true" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { provider: "fixture", source: "live", models: [{ id: "account-model", label: "Account model", reasoningLevels: ["low", "high"] }] });
  assert.equal(calls[0].refresh, true); assert.ok(calls[0].signal instanceof AbortSignal);
  for (const command of [{ type: "settings_models", provider: "fixture", refresh: "yes" }, { type: "settings_models", provider: "fixture", refresh: true }, { type: "settings_models", provider: "fixture", profile: "other" }, { type: "settings_models", provider: "../bad" }]) assert.equal((await bridge.request(command)).error.code, "INVALID_MESSAGE");
  assert.equal((await bridge.request({ type: "settings_models", provider: "unknown" })).ok, false);
});
test("discovered model/reasoning defaults persist; unavailable, stale and unsupported saves fail closed", async (t) => {
  let current = snapshot();
  const service = await fixture(t, async () => current);
  const before = await service.read();
  const content = (reasoning) => JSON.stringify({ appearance: before.appearance, defaults: { provider: "fixture", model: "account-model", reasoning } });
  const saved = await service.save(before.revision, content("high"));
  assert.equal(saved.defaults.model, "account-model"); assert.equal(saved.defaults.reasoning, "high");
  await assert.rejects(service.save(saved.revision, content("max")), /Unsupported/);
  current = snapshot("stale");
  assert.deepEqual((await service.models("fixture")).models[0].reasoningLevels, []);
  await assert.rejects(service.save(saved.revision, content("low")), /Unsupported/);
  current = { ...snapshot(), models: [] };
  await assert.rejects(service.save(saved.revision, content("low")), /Unsupported/);
  assert.equal((await service.read()).revision, saved.revision);
});
test("closing cancels model discovery, blocks late replies and releases bridge admission", async (t) => {
  let signal; let enter;
  const entered = new Promise((resolve) => { enter = resolve; });
  const service = await fixture(t, async (options) => { signal = options.signal; enter(); return new Promise(() => {}); });
  const bridge = new DesktopBridge({ dispose: async () => {} }, () => {}, { settings: service, close: () => service.close() });
  const request = bridge.request({ type: "settings_models", provider: "fixture" });
  await entered;
  assert.equal((await bridge.request({ type: "settings_models", provider: "fixture" })).error.code, "BUSY");
  await bridge.close();
  assert.equal(signal.aborted, true); assert.equal((await request).ok, false);
});
test("malformed or oversized discovery is not projected", async (t) => {
  let current = { ...snapshot(), models: Array(513).fill(snapshot().models[0]) };
  const service = await fixture(t, async () => current);
  await assert.rejects(service.models("fixture"));
  current = { ...snapshot(), models: [{ ...snapshot().models[0], id: "unsafe\nmodel" }] };
  await assert.rejects(service.models("fixture"));
});

test("discovered profile model and effort reach the actual runtime factory after restart, without network or tools", { timeout: 5_000 }, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-account-runtime-")));
  const contexts = [];
  const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("Network forbidden"); });
  const descriptor = { id: "fixture", label: "Fixture", defaultModel: "static-model", credentialRequirement: "oauth",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false }, discoverModels: async () => snapshot(),
    createModel: (context) => { contexts.push(context); return { respond: async () => ({ responseId: "fixture-account-response", text: "Selected account model answered.", toolCalls: [] }) }; },
  };
  const configPath = join(root, "config.json");
  const settings = createDesktopSettingsService({ configPath, profileName: "default", providers: createProviderRegistry([descriptor]) });
  let bridge; let runtime;
  t.after(async () => { await settings.close(); await bridge?.close(); await runtime?.dispose(); await rm(root, { recursive: true, force: true }); });
  const initial = await settings.read();
  const models = await settings.models("fixture", true);
  await settings.save(initial.revision, JSON.stringify({ appearance: initial.appearance, defaults: { provider: "fixture", model: models.models[0].id, reasoning: "high" } }));
  await settings.close();
  const providers = createProviderRegistry([descriptor]);
  const config = await loadDragonsConfig(configPath, providers.ids());
  configureProfileReasoning(providers, config, configPath);
  runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: providers,
    sessionStore: createSessionStore(join(root, "sessions"), { providerIds: providers.ids() }), memoryStore: createMemoryStore(join(root, "memory")),
    skillsDirectory: join(root, "skills"), tools: [], defaultProvider: config.provider, defaultModel: config.models[config.provider] });
  let finish;
  const completion = new Promise((resolve) => { finish = resolve; });
  let releaseDiscovery; let enterDiscovery;
  const entered = new Promise((resolve) => { enterDiscovery = resolve; });
  const metadata = await fixture(t, async () => { enterDiscovery(); return new Promise((resolve) => { releaseDiscovery = resolve; }); });
  bridge = new DesktopBridge(runtime, (event) => { if (["run_completed", "run_failed", "run_cancelled"].includes(event.type)) finish(event); }, { settings: metadata, close: () => metadata.close() });
  const session = await bridge.request({ type: "create" });
  assert.equal(session.ok, true); assert.equal(session.value.model, "account-model");
  const discovery = bridge.request({ type: "settings_models", provider: "fixture" });
  await entered;
  assert.equal((await bridge.request({ type: "settings_models", provider: "fixture" })).error.code, "BUSY");
  // Read-only discovery must not hold the session/run admission lock.
  assert.equal((await bridge.request({ type: "send", content: "Use the selected model." })).ok, true);
  const event = await completion;
  assert.equal(event.type, "run_completed", event.message); assert.equal(event.result.finalText, "Selected account model answered.");
  assert.equal(contexts.length, 1); assert.equal(contexts[0].model, "account-model"); assert.equal(contexts[0].reasoning, "high");
  releaseDiscovery(snapshot());
  assert.equal((await discovery).ok, true);
  assert.equal(network.mock.callCount(), 0);
});
