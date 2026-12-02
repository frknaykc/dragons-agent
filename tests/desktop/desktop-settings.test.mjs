import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Readable } from "node:stream";
import { AsyncEntry } from "@napi-rs/keyring";
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadDragonsConfig, saveDragonsConfig, updateDragonsConfig } from "../../dist/config.js";
import { configureProfileReasoning } from "../../dist/reasoning-preferences.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createDesktopSettingsService } from "../../dist/desktop/settings-service.js";
import { DesktopBridge } from "../../dist/desktop/bridge.js";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";
import { main } from "../../dist/cli.js";

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-settings-")));
  const profile = `settings-${root.split(/[/\\]/).at(-1).toLowerCase()}`;
  const configPath = createDragonsProfileStore({ configPath: join(root, "config.json") }).paths(profile).configPath;
  const calls = [];
  const providers = createProviderRegistry([{
    id: "fixture", label: "Fixture", defaultModel: "model-a", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    modelCatalogue: ["model-a", "model-b"], reasoningModels: { "model-a": ["low", "high"], "model-b": ["high"] },
    discoverModels: async () => { throw new Error("Settings must not discover models"); },
    createModel: (context) => { calls.push(context); return { respond: async () => ({ text: "ok", toolCalls: [] }) }; },
  }]);
  const service = createDesktopSettingsService({ configPath, profileName: profile, providers });
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  return { root, profile, configPath, providers, service, calls };
}
function input(snapshot, overrides = {}) {
  return JSON.stringify({ appearance: snapshot.appearance, defaults: snapshot.defaults, ...overrides });
}

test("appearance customization survives restart and legacy saves, stays profile-scoped and rejects malformed writes", async (t) => {
  const f = await fixture(t);
  const before = await f.service.read();
  const customization = { theme: "dragons-blue", mode: "system", pixelMotion: "animated", chatFont: "Georgia", uiScale: 110, pet: "fox", petEnabled: true, hideTimeline: true };
  const saved = await f.service.save(before.revision, input(before, { appearance: { ...before.appearance, customization } }));
  const reopened = createDesktopSettingsService({ configPath: f.configPath, profileName: f.profile, providers: f.providers });
  t.after(() => reopened.close());
  assert.deepEqual((await reopened.read()).appearance.customization, customization);
  const legacy = await reopened.save(saved.revision, input(saved, { appearance: before.appearance }));
  assert.deepEqual(legacy.appearance.customization, customization);
  const other = await fixture(t);
  assert.equal((await other.service.read()).appearance.customization, undefined);
  const bytes = await readFile(f.configPath, "utf8");
  for (const invalid of [{ mode: "download" }, { pixelMotion: "fast" }, { petSize: 999 }, { chatFont: "url(https://example.invalid)" }, { theme: "dragon", apiKey: "fixture-not-a-key" }]) {
    await assert.rejects(reopened.save(legacy.revision, input(legacy, { appearance: { ...legacy.appearance, customization: invalid } })));
    assert.equal(await readFile(f.configPath, "utf8"), bytes);
  }
  const reset = await reopened.save(legacy.revision, input(legacy, { appearance: { ...legacy.appearance, customization: {} } }));
  assert.deepEqual(reset.appearance.customization, {});
  assert.equal(f.calls.length, 0);
});

test("fallback settings preserve order, disable without losing targets and survive reopen without mutating the live registry", async (t) => {
  const f = await fixture(t);
  const before = await f.service.read();
  assert.deepEqual(before.fallback, { enabled: false, consent: null, targets: [] });
  const fallback = { enabled: true, consent: "allow-context-sharing", targets: [
    { provider: "fixture", model: "model-b" }, { provider: "fixture", model: "model-a" },
  ] };
  const saved = await f.service.save(before.revision, input(before, { fallback }));
  assert.deepEqual(saved.fallback, fallback);
  assert.deepEqual((await loadDragonsConfig(f.configPath, f.providers.ids())).fallback, fallback);
  const reopened = createDesktopSettingsService({ configPath: f.configPath, profileName: f.profile, providers: f.providers });
  t.after(() => reopened.close());
  assert.deepEqual((await reopened.read()).fallback, fallback);
  const ordered = { ...fallback, targets: [...fallback.targets].reverse() };
  const reordered = await f.service.save(saved.revision, input(saved, { fallback: ordered }));
  assert.deepEqual(reordered.fallback, ordered);
  const disabled = await f.service.save(reordered.revision, input(reordered, { fallback: { ...ordered, enabled: false } }));
  assert.deepEqual(disabled.fallback, { ...ordered, enabled: false });
  // Old clients / appearance-only saves cannot clear the new preference accidentally.
  const preserved = await f.service.save(disabled.revision, input(disabled));
  assert.deepEqual(preserved.fallback, disabled.fallback);
  const cleared = await f.service.save(preserved.revision, input(preserved, { fallback: before.fallback }));
  assert.equal((await loadDragonsConfig(f.configPath, f.providers.ids())).fallback, undefined);
  assert.deepEqual(cleared.fallback, before.fallback);
});

test("fallback rejects missing consent, duplicates, oversized/unsafe targets and unknown keys without changing bytes", async (t) => {
  const f = await fixture(t);
  await saveDragonsConfig({ provider: "fixture" }, f.configPath, f.providers.ids());
  const before = await f.service.read();
  const bytes = await readFile(f.configPath, "utf8");
  const target = { provider: "fixture", model: "model-b" };
  const valid = { enabled: true, consent: "allow-context-sharing", targets: [target] };
  for (const fallback of [null, {}, { ...valid, enabled: "true" }, { ...valid, consent: null },
    { ...valid, consent: true }, { ...valid, targets: [] }, { ...valid, targets: [target, target] },
    { ...valid, targets: Array(4).fill(target) }, { ...valid, targets: [{ ...target, model: "not-supported" }] },
    { ...valid, targets: [{ ...target, provider: "unknown" }] }, { ...valid, targets: [{ ...target, model: "bad\nmodel" }] },
    { ...valid, targets: [{ ...target, endpoint: "https://invalid.example" }] }, { ...valid, profile: "other" },
    { ...valid, enabled: false, consent: null }]) {
    await assert.rejects(f.service.save(before.revision, input(before, { fallback })));
    assert.equal(await readFile(f.configPath, "utf8"), bytes);
  }
});

test("fallback offers only runtime-supported catalogue models, not configured custom or discovery-only IDs", async (t) => {
  const f = await fixture(t);
  let discoveryCalls = 0;
  const providers = createProviderRegistry([{ ...f.providers.get("fixture"), discoverModels: async () => {
    discoveryCalls++;
    return { source: "live", scope: "fixture-scope", fetchedAt: new Date().toISOString(), models: [
      { id: "account-only", label: "Account", visible: true, reasoning: [] },
    ] };
  } }]);
  await saveDragonsConfig({ provider: "fixture", models: { fixture: "custom-existing" } }, f.configPath, providers.ids());
  const service = createDesktopSettingsService({ configPath: f.configPath, profileName: f.profile, providers });
  t.after(() => service.close());
  const before = await service.read();
  assert.deepEqual(before.providers[0].fallbackModels, ["model-a", "model-b"]);
  assert.ok(before.providers[0].models.some((model) => model.id === "custom-existing"));
  for (const model of ["account-only", "custom-existing"]) {
    await assert.rejects(service.save(before.revision, input(before, { fallback: {
      enabled: true, consent: "allow-context-sharing", targets: [{ provider: "fixture", model }],
    } })), /Unsupported/);
  }
  assert.equal(discoveryCalls, 0);
});

test("settings round trip uses canonical profile config and never mutates current runtime defaults", async (t) => {
  const f = await fixture(t);
  await saveDragonsConfig({ provider: "fixture", models: { fixture: "custom-existing" }, maxTurns: 7 }, f.configPath, f.providers.ids());
  configureProfileReasoning(f.providers, await loadDragonsConfig(f.configPath, f.providers.ids()), f.configPath);
  const before = await f.service.read();
  assert.equal(before.version, 1);
  assert.equal(before.profile, f.profile);
  assert.match(before.revision, /^[a-f0-9]{64}$/);
  assert.deepEqual(before.defaults, { provider: "fixture", model: "custom-existing", reasoning: "default" });
  assert.deepEqual(before.providers[0].models.map((model) => model.id), ["custom-existing", "model-a", "model-b"]);
  const appearance = { compactLayout: true, sidebarRight: true, hudMode: true, sidebarWidth: 360, inspectorWidth: 280 };
  const saved = await f.service.save(before.revision, input(before, { appearance, defaults: { provider: "fixture", model: "model-b", reasoning: "high" } }));
  assert.notEqual(saved.revision, before.revision);
  assert.deepEqual(saved.appearance, appearance);
  const config = await loadDragonsConfig(f.configPath, f.providers.ids());
  assert.equal(config.maxTurns, 7);
  assert.equal(config.models.fixture, "model-b");
  assert.equal(config.reasoning.fixture["model-b"], "high");
  assert.deepEqual(config.desktop.appearance, appearance);
  f.providers.createModel("fixture", { model: "model-b" });
  assert.equal(f.calls.at(-1).reasoning, undefined);
  const reopened = createDesktopSettingsService({ configPath: f.configPath, profileName: f.profile, providers: f.providers });
  assert.deepEqual(await reopened.read(), saved);
  await reopened.close();
  await f.service.save(saved.revision, input(saved, { defaults: { ...saved.defaults, reasoning: "default" } }));
  assert.equal((await loadDragonsConfig(f.configPath, f.providers.ids())).reasoning.fixture["model-b"], undefined);
});

test("reads faithfully expose discovery-only persisted reasoning without claiming offline support", async (t) => {
  const f = await fixture(t);
  const providers = createProviderRegistry([{ ...f.providers.get("fixture"), reasoningModels: undefined }]);
  const service = createDesktopSettingsService({ configPath: f.configPath, profileName: f.profile, providers });
  t.after(() => service.close());
  await saveDragonsConfig({ provider: "fixture", reasoning: { fixture: { "model-a": "high" } } }, f.configPath, providers.ids());
  const before = await service.read();
  assert.equal(before.defaults.reasoning, "high");
  assert.deepEqual(before.providers[0].models[0].reasoningLevels, []);
  const appearanceSaved = await service.save(before.revision, input(before, { appearance: { ...before.appearance, compactLayout: true } }));
  assert.equal(appearanceSaved.defaults.reasoning, "high");
  await assert.rejects(service.save(appearanceSaved.revision, input(appearanceSaved, { defaults: { ...before.defaults, model: "model-b" } })), /Unsupported/);
  const saved = await service.save(appearanceSaved.revision, input(appearanceSaved, { defaults: { ...before.defaults, reasoning: "default" } }));
  assert.equal(saved.defaults.reasoning, "default");
});

test("settings reject malformed, unknown and unsupported input without changing bytes", async (t) => {
  const f = await fixture(t);
  await saveDragonsConfig({ provider: "fixture" }, f.configPath, f.providers.ids());
  const snapshot = await f.service.read();
  const bytes = await readFile(f.configPath, "utf8");
  const invalid = ["{", "null", input(snapshot, { surprise: true }),
    input(snapshot, { appearance: { ...snapshot.appearance, sidebarWidth: 179 } }),
    input(snapshot, { appearance: { ...snapshot.appearance, inspectorWidth: 521 } }),
    input(snapshot, { appearance: { ...snapshot.appearance, hudMode: "true" } }),
    input(snapshot, { defaults: { ...snapshot.defaults, provider: "unknown" } }),
    input(snapshot, { defaults: { ...snapshot.defaults, model: "unconfigured" } }),
    input(snapshot, { defaults: { ...snapshot.defaults, reasoning: "max" } }),
    input(snapshot, { defaults: { ...snapshot.defaults, path: f.root } }),
    input(snapshot, { profile: "default" }), " ".repeat(16_385)];
  for (const content of invalid) {
    await assert.rejects(f.service.save(snapshot.revision, content));
    assert.equal(await readFile(f.configPath, "utf8"), bytes);
  }
  await assert.rejects(f.service.save("bad-revision", input(snapshot)));
  await writeFile(f.configPath, "{broken");
  await assert.rejects(f.service.read());
  await assert.rejects(f.service.save(snapshot.revision, input(snapshot)));
  assert.equal(await readFile(f.configPath, "utf8"), "{broken");
});

test("revision includes unrelated config, concurrent settings writers have one winner", async (t) => {
  const f = await fixture(t);
  const before = await f.service.read();
  await saveDragonsConfig({ maxTurns: 9 }, f.configPath, f.providers.ids());
  await assert.rejects(f.service.save(before.revision, input(before)), /stale/i);
  const fresh = await f.service.read();
  const other = createDesktopSettingsService({ configPath: f.configPath, profileName: f.profile, providers: f.providers });
  t.after(() => other.close());
  const outcomes = await Promise.allSettled([
    f.service.save(fresh.revision, input(fresh, { appearance: { ...fresh.appearance, compactLayout: true } })),
    other.save(fresh.revision, input(fresh, { appearance: { ...fresh.appearance, sidebarRight: true } })),
  ]);
  assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
  assert.equal((await loadDragonsConfig(f.configPath, f.providers.ids())).maxTurns, 9);
});

test("reasoning persistence merges only changed selections, preserving settings changes", async (t) => {
  const f = await fixture(t);
  // Disable account discovery in this test: runtime reasoning requires actual live capabilities.
  const providers = createProviderRegistry([{ ...f.providers.get("fixture"), discoverModels: undefined }]);
  configureProfileReasoning(providers, {}, f.configPath);
  const before = await f.service.read();
  await f.service.save(before.revision, input(before, { defaults: { provider: "fixture", model: "model-b", reasoning: "high" } }));
  await providers.reasoning("fixture", "model-a", "low");
  const config = await loadDragonsConfig(f.configPath, providers.ids());
  assert.equal(config.models.fixture, "model-b");
  assert.deepEqual({ ...config.reasoning.fixture }, { "model-b": "high", "model-a": "low" });
  assert.ok(config.desktop.appearance);
});

test("another process cannot overwrite a config while its transaction holds the write lock", async (t) => {
  const f = await fixture(t);
  await saveDragonsConfig({}, f.configPath, f.providers.ids());
  const entered = deferred(); const release = deferred();
  const writer = updateDragonsConfig(f.configPath, f.providers.ids(), async (current) => {
    entered.resolve(); await release.promise; return { ...current, maxTurns: 11 };
  });
  const observed = writer.catch(() => undefined);
  await entered.promise;
  try {
    const moduleUrl = new URL("../../dist/config.js", import.meta.url).href;
    const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "--eval", `
      import { saveDragonsConfig } from ${JSON.stringify(moduleUrl)};
      try { await saveDragonsConfig({ maxTurns: 99 }, process.argv[1], ["fixture"]); console.log("wrote"); }
      catch (error) { if (!/write lock/i.test(error.message)) throw error; console.log("blocked"); }
    `, f.configPath], { env: {}, timeout: 10_000 });
    assert.equal(stdout.trim(), "blocked");
  } finally { release.resolve(); await observed; }
  await writer;
  assert.equal((await loadDragonsConfig(f.configPath, f.providers.ids())).maxTurns, 11);
});

test("CLI config and interactive model/provider writes preserve newer Desktop settings", async (t) => {
  const f = await fixture(t);
  const before = await f.service.read();
  const appearance = { ...before.appearance, sidebarWidth: 300, compactLayout: true };
  await f.service.save(before.revision, input(before, { appearance }));
  for (const [args, lines] of [
    [["config", "set-model", "fixture", "model-b"], []],
    [[], ["/model model-a\n/provider fixture\n/exit\n"]],
  ]) {
    await main(args, { config: { provider: "fixture" }, configPath: f.configPath, workingDirectory: f.root,
      providerRegistry: f.providers, model: { respond: async () => assert.fail("No provider call") }, tools: [],
      sessionDirectory: join(f.root, "sessions"), memoryDirectory: join(f.root, "memory"), skillsDirectory: join(f.root, "skills"),
      input: Readable.from(lines), write: () => {},
    });
    assert.deepEqual((await loadDragonsConfig(f.configPath, f.providers.ids())).desktop.appearance, appearance);
  }
});

test("queued settings saves cannot commit after close", async (t) => {
  const f = await fixture(t);
  const before = await f.service.read();
  const entered = deferred();
  const release = deferred();
  const blocker = updateDragonsConfig(f.configPath, f.providers.ids(), async (current) => {
    entered.resolve(); await release.promise; return current;
  });
  await entered.promise;
  const save = f.service.save(before.revision, input(before));
  const rejected = assert.rejects(save, /closed/i);
  const closed = f.service.close();
  release.resolve();
  await Promise.all([blocker, rejected, closed]);
  assert.equal((await loadDragonsConfig(f.configPath, f.providers.ids())).desktop, undefined);
  await assert.rejects(f.service.read(), /closed/i);
});

test("oversized and symlink config fail closed without touching target", async (t) => {
  const f = await fixture(t);
  await saveDragonsConfig({}, f.configPath, f.providers.ids());
  await writeFile(f.configPath, " ".repeat(1_048_577));
  await assert.rejects(f.service.read());
  await rm(f.configPath);
  const outside = join(f.root, "untouched.json");
  await writeFile(outside, "{}");
  await symlink(outside, f.configPath);
  await assert.rejects(f.service.read());
  await assert.rejects(saveDragonsConfig({}, f.configPath, f.providers.ids()));
  assert.equal(await readFile(outside, "utf8"), "{}");
});

test("bridge enforces exact schema, permits read during admission and serializes saves", async (t) => {
  const f = await fixture(t);
  const before = await f.service.read();
  const entered = deferred(); const release = deferred(); const voiceClosed = deferred();
  const runtime = { dispose: async () => {}, cancelRun: () => false };
  const bridge = new DesktopBridge(runtime, () => {}, { settings: { ...f.service, save: async (...args) => {
    entered.resolve(); await release.promise; return f.service.save(...args);
  } }, voice: { cancel: () => {}, close: () => voiceClosed.promise }, close: () => f.service.close() });
  t.after(() => bridge.close());
  const invalid = [ { type: "settings_read", path: f.configPath }, { type: "settings_read", profile: "default" },
    { type: "settings_save", revision: before.revision, content: input(before, { fallback: { enabled: true, consent: null, targets: [{ provider: "fixture", model: "model-b" }] } }) },
    { type: "settings_save", revision: "x", content: input(before) },
    { type: "settings_save", revision: before.revision, content: "{}" },
    { type: "settings_save", revision: before.revision, content: input(before), extra: "x" } ];
  for (const command of invalid) assert.equal((await bridge.request(command)).error.code, "INVALID_MESSAGE");
  const save = bridge.request({ type: "settings_save", revision: before.revision, content: input(before) });
  await entered.promise;
  assert.equal((await bridge.request({ type: "settings_read" })).ok, true);
  assert.equal((await bridge.request({ type: "settings_save", revision: before.revision, content: input(before) })).error.code, "BUSY");
  const closed = bridge.close();
  await assert.rejects(f.service.read(), /closed/i);
  release.resolve();
  assert.equal((await save).error.code, "CLOSED");
  voiceClosed.resolve();
  await closed;
  assert.equal((await bridge.request({ type: "settings_read" })).error.code, "CLOSED");
});

test("bridge revokes auth immediately while settings cleanup stalls and reentrant close shares ownership", async () => {
  const cleanup = deferred();
  let revoked = false;
  let reentrant;
  let disposed = 0;
  const bridge = new DesktopBridge({ dispose: async () => { disposed++; } }, () => {}, {
    settings: { close: () => { reentrant = bridge.close(); return cleanup.promise; } },
    close: async () => { revoked = true; },
  });
  const closing = bridge.close();
  try {
    assert.equal(revoked, true);
    assert.equal(reentrant, closing);
    assert.equal(bridge.close(), closing);
    assert.equal(disposed, 0);
  } finally { cleanup.resolve(); await closing; }
  assert.equal(disposed, 1);
});

test("settings saves are refused during an active run, while reads remain available", async (t) => {
  const f = await fixture(t);
  const before = await f.service.read();
  const done = deferred();
  const sessionId = "00000000-0000-4000-8000-000000000001";
  const runtime = {
    createSession: async () => ({ id: sessionId, provider: "fixture", model: "model-a" }),
    sendUserInput: async () => ({ id: "fixture-run", sessionId, cancel: () => done.resolve(), result: done.promise,
      events: (async function* () { await done.promise; })() }),
    dispose: async () => { done.resolve(); },
  };
  const bridge = new DesktopBridge(runtime, () => {}, { settings: f.service, close: () => f.service.close() });
  t.after(() => bridge.close());
  assert.equal((await bridge.request({ type: "create" })).ok, true);
  assert.equal((await bridge.request({ type: "send", content: "fixture" })).ok, true);
  assert.equal((await bridge.request({ type: "settings_save", revision: before.revision, content: input(before) })).error.code, "BUSY");
  assert.deepEqual((await bridge.request({ type: "settings_read" })).value, before);
});

test("concurrent reasoning changes share the config transaction with settings", async (t) => {
  const f = await fixture(t);
  const descriptor = { ...f.providers.get("fixture"), discoverModels: undefined };
  const a = createProviderRegistry([descriptor]);
  const b = createProviderRegistry([descriptor]);
  configureProfileReasoning(a, {}, f.configPath);
  configureProfileReasoning(b, {}, f.configPath);
  await Promise.all([a.reasoning("fixture", "model-a", "low"), b.reasoning("fixture", "model-b", "high")]);
  assert.deepEqual({ ...(await loadDragonsConfig(f.configPath, f.providers.ids())).reasoning.fixture }, { "model-a": "low", "model-b": "high" });
  const before = await f.service.read();
  await a.reasoning("fixture", "model-a", "high");
  await assert.rejects(f.service.save(before.revision, input(before)), /stale/i);
});

test("invalid persisted desktop namespace and linked profile directory never reset", async (t) => {
  const f = await fixture(t);
  await saveDragonsConfig({}, f.configPath, f.providers.ids());
  for (const desktop of [{}, { appearance: { ...((await f.service.read()).appearance), extra: true } }]) {
    const bytes = JSON.stringify({ desktop });
    await writeFile(f.configPath, bytes);
    await assert.rejects(f.service.read());
    assert.equal(await readFile(f.configPath, "utf8"), bytes);
    await writeFile(f.configPath, "{}");
  }
  const alias = join(f.root, "linked-profile");
  await symlink(join(f.configPath, ".."), alias, "dir");
  const linked = createDesktopSettingsService({ configPath: join(alias, "config.json"), profileName: f.profile, providers: f.providers });
  await assert.rejects(linked.read());
  await linked.close();
});

test("real host owns profile-pinned settings and restart loads saved provider/model defaults", async (t) => {
  const f = await fixture(t);
  const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("Network forbidden"); });
  const native = ["getPassword", "setPassword", "deletePassword"].map((method) =>
    t.mock.method(AsyncEntry.prototype, method, async () => { throw new Error("Native credentials forbidden"); }));
  const rootConfig = join(f.root, "config.json");
  const otherName = `${f.profile}-other`;
  const otherPath = createDragonsProfileStore({ configPath: rootConfig }).paths(otherName).configPath;
  await saveDragonsConfig({ provider: "local", model: "untouched-profile" }, otherPath);
  const otherBytes = await readFile(otherPath, "utf8");
  await saveDragonsConfig({ provider: "local", model: "fixture-custom" }, f.configPath);
  let runtime = await createDesktopRuntime(f.root, { configPath: rootConfig, profileName: f.profile });
  let controls = desktopLocalControls(runtime);
  t.after(async () => { await controls.close(); await runtime.dispose(); });
  const before = await controls.settings.read();
  assert.equal(before.defaults.model, "fixture-custom");
  const openai = before.providers.find((provider) => provider.id === "openai-api");
  const selected = openai.models.find((model) => model.reasoningLevels.includes("high"));
  await controls.selectProfile(otherName);
  await controls.settings.save(before.revision, input(before, { defaults: { provider: openai.id, model: selected.id, reasoning: "high" } }));
  assert.equal((await controls.settings.read()).profile, f.profile);
  const savedConfig = await loadDragonsConfig(f.configPath);
  assert.equal(savedConfig.models.local, "fixture-custom");
  assert.equal(savedConfig.model, undefined);
  assert.equal(await readFile(otherPath, "utf8"), otherBytes);
  assert.equal((await runtime.createSession()).provider, "local");
  await controls.close(); await runtime.dispose();
  await assert.rejects(controls.settings.read(), /closed/i);
  runtime = await createDesktopRuntime(f.root, { configPath: rootConfig, profileName: f.profile });
  controls = desktopLocalControls(runtime);
  const session = await runtime.createSession();
  assert.equal(session.provider, "openai-api");
  assert.equal(session.model, selected.id);
  assert.equal((await controls.settings.read()).defaults.reasoning, "high");
  assert.equal(network.mock.callCount(), 0);
  for (const operation of native) assert.equal(operation.mock.callCount(), 0);
});
