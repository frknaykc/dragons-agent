import assert from "node:assert/strict";
import test from "node:test";
import { DesktopBridge } from "../../dist/desktop/bridge.js";
import { AsyncEntry } from "@napi-rs/keyring";
import { mkdtemp, realpath, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDesktopProviderConnections } from "../../dist/desktop/provider-connections.js";
import { createBuiltInProviderRegistry } from "../../dist/provider/builtins.js";
import { loadDragonsConfig, saveDragonsConfig } from "../../dist/config.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";

async function workspace(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "connections-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
function sse() {
  return new Response(`data: ${JSON.stringify({ id: "fixture", choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
}

const revision = "a".repeat(64);
const metadata = { revision, providers: [{ id: "local", label: "Local", kind: "local", connected: false }], localEndpoint: "" };
function deferred() { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; }

test("connections commands are exact, admission-owned, sanitized and revoked on close", async () => {
  const gate = deferred();
  const runtime = { dispose: async () => {} };
  const bridge = new DesktopBridge(runtime, () => {}, {
    providerConnections: { read: () => gate.promise, save: async () => metadata, close: async () => {} }, close: async () => {},
  });
  assert.equal((await bridge.request({ type: "provider_connections", secret: "forbidden" })).error?.code, "INVALID_MESSAGE");
  assert.equal((await bridge.request({ type: "provider_endpoint_save", revision: "bad", endpoint: "" })).error?.code, "INVALID_MESSAGE");
  const reading = bridge.request({ type: "provider_connections" });
  assert.equal((await bridge.request({ type: "provider_connections" })).error?.code, "BUSY");
  assert.equal((await bridge.request({ type: "provider_endpoint_save", revision, endpoint: "" })).error?.code, "BUSY");
  await bridge.close();
  gate.resolve(metadata);
  assert.equal((await reading).error?.code, "CLOSED");
  assert.equal((await bridge.request({ type: "provider_connections" })).error?.code, "CLOSED");
});

test("create and slash new resolve fresh saved defaults while preserving explicit choices", async () => {
  const created = [];
  let defaults = { provider: "local", model: "saved-one" };
  const runtime = {
    createSession: async (input) => { created.push(input); return { id: `session-${created.length}`, ...input }; },
    dispose: async () => {},
  };
  const bridge = new DesktopBridge(runtime, () => {}, {
    sessionDefaults: async (provider) => provider ? { provider, model: "provider-saved" } : defaults,
    close: async () => {},
  });
  assert.equal((await bridge.request({ type: "create" })).ok, true);
  assert.deepEqual(created[0], defaults);
  defaults = { provider: "anthropic", model: "saved-two" };
  assert.equal((await bridge.request({ type: "slash", content: "/new" })).ok, true);
  assert.deepEqual(created[1], defaults);
  await bridge.request({ type: "create", provider: "gemini", model: "explicit" });
  assert.deepEqual(created[2], { provider: "gemini", model: "explicit" });
  await bridge.close();
});

test("connections expose only authoritative boolean presence and config; CAS rejects unsafe URLs and disconnect persists", async (t) => {
  const root = await workspace(t);
  const configPath = join(root, "config.json");
  let live;
  const providers = createBuiltInProviderRegistry({ getLocalEndpoint: () => live });
  let reads = 0;
  let loginPending = true;
  const options = { configPath, providers, loginPending: () => loginPending, endpointChanged: (endpoint) => { live = endpoint; }, connected: async (id) => {
    reads++;
    if (id === "gemini") throw new Error("synthetic-private-store-detail");
    return id === "chatgpt" || id === "anthropic";
  } };
  const service = createDesktopProviderConnections(options);
  t.after(() => service.close());
  const before = await service.read();
  assert.match(before.revision, /^[a-f0-9]{64}$/);
  assert.equal(reads, 5);
  assert.deepEqual(Object.keys(before).sort(), ["localEndpoint", "providers", "revision"]);
  for (const provider of before.providers) assert.deepEqual(Object.keys(provider).sort(), ["connected", "id", "kind", "label", ...(provider.kind === "account" ? ["loginPending"] : [])]);
  assert.equal(before.providers.find((p) => p.id === "chatgpt").kind, "account");
  assert.deepEqual(before.providers.map((p) => p.connected), [false, true, true, false, false, false]);
  assert.equal(before.providers.find((p) => p.id === "chatgpt").loginPending, true);
  loginPending = false;
  assert.equal((await service.read()).providers.find((p) => p.id === "chatgpt").loginPending, false);
  const saved = await service.save(before.revision, "https://custom.example.invalid/v1/");
  assert.equal(live, "https://custom.example.invalid/v1");
  assert.equal(saved.providers.find((p) => p.id === "local").connected, true);
  const bytes = await readFile(configPath, "utf8");
  for (const endpoint of ["http://example.invalid/v1", "http://localhost/v1", "https://user:secret@example.invalid", "https://example.invalid/?key=synthetic", "https://example.invalid/#secret", "file:///etc/passwd", " ", "x".repeat(2049)]) {
    await assert.rejects(service.save(saved.revision, endpoint));
    assert.equal(await readFile(configPath, "utf8"), bytes);
  }
  await assert.rejects(service.save(before.revision, ""), /stale/i);
  const reopened = createDesktopProviderConnections(options);
  t.after(() => reopened.close());
  assert.deepEqual(await reopened.read(), saved);
  const disconnected = await reopened.save(saved.revision, "");
  assert.equal(disconnected.localEndpoint, "");
  assert.equal(disconnected.providers.find((p) => p.id === "local").connected, false);
  assert.equal((await loadDragonsConfig(configPath)).localEndpoint, undefined);
  assert.equal(live, undefined);
  const closed = service.close();
  await assert.rejects(service.save(disconnected.revision, "http://127.0.0.1:11435/v1"), /closed/i);
  await closed;
});

test("closing revokes a pending metadata read and queued endpoint save", async (t) => {
  const root = await workspace(t);
  const entered = deferred(); const gate = deferred();
  const service = createDesktopProviderConnections({ configPath: join(root, "config.json"), providers: createBuiltInProviderRegistry(),
    connected: async () => { entered.resolve(); await gate.promise; return true; }, endpointChanged: () => { throw new Error("late mutation"); } });
  const reading = service.read();
  const rejected = assert.rejects(reading, /closed/i);
  await entered.promise;
  const closing = service.close();
  await assert.rejects(service.save(revision, "http://127.0.0.1:11435/v1"), /closed/i);
  gate.resolve();
  await rejected; await closing;
});

test("endpoint save changes actual Local factory requests, not existing model instances or default CLI behavior", async (t) => {
  const root = await workspace(t);
  let endpoint;
  const providers = createBuiltInProviderRegistry({ getLocalEndpoint: () => endpoint });
  const service = createDesktopProviderConnections({ configPath: join(root, "config.json"), providers,
    connected: async () => false, endpointChanged: (next) => { endpoint = next; } });
  t.after(() => service.close());
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { requests.push({ url: String(url), headers: new Headers(init.headers) }); return sse(); });
  const oldModel = providers.createModel("local");
  let saved = await service.save((await service.read()).revision, "http://127.0.0.1:12435/v1");
  const localModel = providers.createModel("local");
  saved = await service.save(saved.revision, "https://custom.example.invalid/v1");
  const customModel = providers.createModel("local");
  saved = await service.save(saved.revision, "");
  for (const model of [oldModel, localModel, customModel, providers.createModel("local")]) {
    await model.respond({ task: "fixture", tools: [], toolOutputs: [] });
  }
  assert.deepEqual(requests.map((request) => request.url), [
    "http://127.0.0.1:11434/v1/chat/completions", "http://127.0.0.1:12435/v1/chat/completions",
    "https://custom.example.invalid/v1/chat/completions", "http://127.0.0.1:11434/v1/chat/completions",
  ]);
  for (const request of requests) assert.equal(request.headers.get("authorization"), null);
});

test("real host new Desktop sessions use saved defaults immediately, attached sessions stay unchanged and reasoning applies next run", async (t) => {
  const root = await workspace(t);
  const rootConfig = join(root, "config.json");
  const profileName = "connections-defaults";
  const configPath = createDragonsProfileStore({ configPath: rootConfig }).paths(profileName).configPath;
  await saveDragonsConfig({ provider: "local", model: "original-model" }, configPath);
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Network forbidden"); });
  t.mock.method(AsyncEntry.prototype, "getPassword", async () => null);
  const runtime = await createDesktopRuntime(root, { configPath: rootConfig, profileName });
  const local = desktopLocalControls(runtime);
  const bridge = new DesktopBridge(runtime, () => {}, local);
  t.after(() => bridge.close());
  const first = await bridge.request({ type: "create" });
  assert.equal(first.value.model, "original-model");
  const before = await local.settings.read();
  const provider = before.providers.find((item) => item.id === "openai-api");
  const model = provider.models.find((item) => item.reasoningLevels.includes("high"));
  const save = await bridge.request({ type: "settings_save", revision: before.revision, content: JSON.stringify({
    appearance: before.appearance, defaults: { provider: provider.id, model: model.id, reasoning: "high" },
  }) });
  assert.equal(save.ok, true);
  const attached = (await bridge.request({ type: "status" })).value.session;
  assert.equal(attached.id, first.value.id);
  assert.equal(attached.provider, "local");
  assert.equal(attached.model, "original-model");
  assert.match(await local.reasoning(provider.id, model.id), /^Reasoning: high\./);
  const next = await bridge.request({ type: "slash", content: "/new" });
  assert.equal(next.ok, true);
  const current = (await bridge.request({ type: "status" })).value.session;
  assert.equal(current.provider, provider.id);
  assert.equal(current.model, model.id);
  assert.notEqual(current.id, attached.id);
  const explicit = await bridge.request({ type: "create", provider: "local", model: "explicit-model" });
  assert.equal(explicit.value.model, "explicit-model");
  const reread = await local.settings.read();
  assert.equal(reread.revision, save.value.revision, "applying reasoning must not re-persist settings");
});

test("real host connections honor native, selected-slot and environment resolution without provider networking", async (t) => {
  const root = await workspace(t);
  const rootConfig = join(root, "config.json");
  const profileName = "connections-auth";
  const configPath = createDragonsProfileStore({ configPath: rootConfig }).paths(profileName).configPath;
  await saveDragonsConfig({ provider: "local", apiKeySlots: { gemini: "selected" } }, configPath);
  const originalEnvironment = {};
  for (const name of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY"]) {
    originalEnvironment[name] = process.env[name]; delete process.env[name];
  }
  t.after(() => { for (const [name, value] of Object.entries(originalEnvironment)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } });
  process.env.ANTHROPIC_API_KEY = "synthetic-environment-fixture";
  process.env.GEMINI_API_KEY = "synthetic-must-not-bypass-selected-slot";
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Network forbidden"); });
  // Missing OS entries: selected slot cannot be recovered and must not fall back to env.
  t.mock.method(AsyncEntry.prototype, "getPassword", async () => null);
  const runtime = await createDesktopRuntime(root, { configPath: rootConfig, profileName });
  const local = desktopLocalControls(runtime);
  const bridge = new DesktopBridge(runtime, () => {}, local);
  t.after(() => bridge.close());
  const before = await bridge.request({ type: "provider_connections" });
  assert.equal(before.ok, true);
  assert.deepEqual(before.value.providers.map(({ id, connected }) => [id, connected]), [
    ["openai-api", false], ["chatgpt", false], ["anthropic", true], ["gemini", false], ["openrouter", false], ["local", false],
  ]);
  assert.equal(JSON.stringify(before).includes("synthetic-"), false);
  const saved = await bridge.request({ type: "provider_endpoint_save", revision: before.value.revision, endpoint: "http://127.0.0.1:12435/v1" });
  assert.equal(saved.ok, true);
  assert.equal(saved.value.providers.find((p) => p.id === "local").connected, true);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { requests.push({ url: String(url), headers: new Headers(init.headers) }); return sse(); });
  const session = await bridge.request({ type: "create" });
  const run = await runtime.sendUserInput({ sessionId: session.value.id, content: "Reply briefly." });
  await Promise.all([run.result, (async () => { for await (const _event of run.events) { /* drain */ } })()]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "http://127.0.0.1:12435/v1/chat/completions");
  assert.equal(requests[0].headers.get("authorization"), null);
  await bridge.close();
  await assert.rejects(local.providerConnections.read(), /closed/i);
});
