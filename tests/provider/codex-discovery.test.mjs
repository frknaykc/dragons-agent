import assert from "node:assert/strict";
import test from "node:test";
import { createBuiltInProviderRegistry } from "../../dist/provider/builtins.js";
import { createCodexModelDiscovery, codexModelScope } from "../../dist/provider/codex-models.js";
import { createCodexAgentModel } from "../../dist/provider/codex.js";
import { DRAGONS_VERSION } from "../../dist/version.js";

const auth = (accountId = "fixture-account") => ({ accountId, accessToken: `fixture-access-${accountId}`, refreshToken: "fixture-refresh", expiresAt: "2099-01-01T00:00:00.000Z", tokenType: "Bearer" });
const item = (slug = "fixture-new", extra = {}) => ({ slug, display_name: "Fixture model", visibility: "list", priority: 0,
  supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }], ...extra });
const response = (models = [item()]) => Response.json({ models });
const credentials = { getValidCredentials: async () => auth() };
const request = { task: "fixture", tools: [], toolOutputs: [] };
const unavailable = /ChatGPT model discovery unavailable/;
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };

test("ChatGPT exposes account discovery without resolving credentials during registration", () => {
  let calls = 0;
  const registry = createBuiltInProviderRegistry({ apiKeyAuth: false, chatgptAuth: { credentials: { async getValidCredentials() { calls++; throw new Error("fixture signed out"); } } } });
  assert.equal(calls, 0);
  assert.equal(typeof registry.get("chatgpt").discoverModels, "function");
  assert.equal(registry.get("chatgpt").reasoningModels, undefined);
  assert.equal(registry.get("openai-api").discoverModels, undefined);
});

test("discovery uses authenticated Codex endpoint, version, first-party identity and immutable metadata", async () => {
  let calls = 0;
  const discover = createCodexModelDiscovery(credentials, { fetchImpl: async (url, init) => {
    calls++;
    // Backend compatibility is the pinned Codex protocol version, not Dragons' package version.
    assert.equal(String(url), "https://chatgpt.com/backend-api/codex/models?client_version=0.164.0");
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("authorization"), `Bearer ${auth().accessToken}`);
    assert.equal(headers.get("chatgpt-account-id"), auth().accountId);
    assert.equal(headers.get("originator"), "dragons-agent");
    assert.equal(headers.get("user-agent"), `DragonsAgent/${DRAGONS_VERSION} (ChatGPT Subscription Experimental)`);
    return response([item("second", { priority: 2 }), item("first", { priority: 1, display_name: "Fixture\u001b[31m\n", supported_reasoning_levels: [{ effort: "high" }, { effort: "future-effort" }, { effort: "high" }] }), item("hidden", { visibility: "hide", priority: 3 })]);
  } });
  const result = await discover();
  assert.equal(result.source, "live");
  assert.deepEqual(result.models.map((m) => m.id), ["first", "second", "hidden"]);
  assert.deepEqual(result.models[0].reasoning, ["high"]);
  assert.doesNotMatch(result.models[0].label, /[\u001b\n]/);
  assert.equal(result.models[2].visible, false);
  assert.ok(Object.isFrozen(result.models) && Object.isFrozen(result.models[0].reasoning));
  assert.ok(!JSON.stringify(result).includes(auth().accessToken));
  assert.ok(!JSON.stringify(result).includes(auth().accountId));
  assert.equal((await discover()).source, "cache");
  assert.equal(calls, 1);
});

test("TTL, explicit refresh, stale failure and recovery never silently restore freshness", async () => {
  let now = 1_000_000;
  let fail = false;
  let calls = 0;
  const discover = createCodexModelDiscovery(credentials, { now: () => now, fetchImpl: async () => {
    calls++;
    if (fail) throw new Error("fixture server private details");
    return response();
  } });
  const first = await discover();
  now += 1000;
  assert.equal((await discover()).source, "cache");
  fail = true;
  const stale = await discover({ refresh: true });
  assert.equal(stale.source, "stale");
  assert.equal(stale.fetchedAt, first.fetchedAt);
  assert.equal((await discover()).source, "stale");
  assert.equal(calls, 3);
  fail = false;
  assert.equal((await discover()).source, "live");
  now += 5 * 60_000;
  assert.equal((await discover()).source, "live");
  assert.equal(calls, 5);
});

test("account changes, token rotation, logout and registry instances cannot reuse another scope", async () => {
  let current = auth();
  let fail = false;
  const scoped = { getValidCredentials: async () => { if (!current) throw new Error("fixture signed out"); return current; } };
  const transport = async () => { if (fail) throw new Error("offline"); return response(); };
  const discover = createCodexModelDiscovery(scoped, { fetchImpl: transport });
  const first = await discover();
  current = auth("other-account");
  fail = true;
  await assert.rejects(discover(), unavailable);
  fail = false;
  assert.notEqual((await discover()).scope, first.scope);
  current = { ...current, accessToken: "fixture-rotated" };
  fail = true;
  await assert.rejects(discover(), unavailable);
  fail = false;
  await discover();
  current = undefined;
  await assert.rejects(discover(), unavailable);
  current = auth();
  fail = true;
  await assert.rejects(discover(), unavailable);
  await assert.rejects(createCodexModelDiscovery(scoped, { fetchImpl: transport })(), unavailable);
});

for (const status of [401, 403]) test(`HTTP ${status} discards cached metadata`, async () => {
  let deny = false;
  const discover = createCodexModelDiscovery(credentials, { fetchImpl: async () => deny ? new Response("fixture-private-body", { status }) : response() });
  await discover();
  deny = true;
  await assert.rejects(discover({ refresh: true }), unavailable);
  await assert.rejects(discover(), unavailable);
});

for (const [name, bad] of Object.entries({
  duplicate: { models: [item("duplicate"), item("duplicate")] },
  control: { models: [item("bad\nmodel")] },
  prototype: { models: [item("__proto__")] },
  label: { models: [item("fixture", { display_name: "x".repeat(129) })] },
  reasoning: { models: [item("fixture", { supported_reasoning_levels: "high" })] },
  levels: { models: [item("fixture", { supported_reasoning_levels: Array(33).fill({ effort: "high" }) })] },
  count: { models: Array(129).fill(item()) },
  shape: { error: "fixture-private-server-payload" },
})) test(`malformed catalogue rejected: ${name}`, async () => {
  const discover = createCodexModelDiscovery(credentials, { fetchImpl: async () => Response.json(bad) });
  await assert.rejects(discover(), (error) => unavailable.test(error.message) && !error.message.includes("fixture-private"));
});

test("empty account catalogue does not invent embedded models", async () => {
  assert.deepEqual((await createCodexModelDiscovery(credentials, { fetchImpl: async () => response([]) })()).models, []);
});

test("instruction-rich catalogues over 512 KiB retain only bounded picker metadata", async () => {
  const discover = createCodexModelDiscovery(credentials, { fetchImpl: async () => response([
    item("fixture-large", { base_instructions: "fixture-only ".repeat(60000) }),
  ]) });
  const result = await discover();
  assert.equal(result.models[0].id, "fixture-large");
  assert.deepEqual(Object.keys(result.models[0]).sort(), ["id", "label", "reasoning", "visible"]);
  assert.ok(JSON.stringify(await discover()).length < 1024);
});

test("catalogue body at the 2 MiB boundary is accepted", async () => {
  const body = JSON.stringify({ models: [item()] }).padEnd(2 * 1024 * 1024, " ");
  const discover = createCodexModelDiscovery(credentials, { fetchImpl: async () => new Response(body) });
  assert.equal((await discover()).models.length, 1);
});

for (const advertised of [true, false]) test(`oversized body is cancelled (${advertised ? "content-length" : "stream"})`, async () => {
  let cancelled = false;
  const discover = createCodexModelDiscovery(credentials, { fetchImpl: async () => new Response(new ReadableStream({
    start(controller) { if (!advertised) controller.enqueue(new Uint8Array(2 * 1024 * 1024 + 1)); },
    cancel() { cancelled = true; },
  }), { headers: advertised ? { "content-length": String(2 * 1024 * 1024 + 1) } : {} }) });
  await assert.rejects(discover(), unavailable);
  assert.equal(cancelled, true);
});

test("timeout bounds non-cooperative auth, transport and body reads", async () => {
  const never = () => new Promise(() => {});
  await assert.rejects(createCodexModelDiscovery({ getValidCredentials: never }, { timeoutMilliseconds: 20, fetchImpl: () => assert.fail("auth must finish first") })(), unavailable);
  await assert.rejects(createCodexModelDiscovery(credentials, { timeoutMilliseconds: 20, fetchImpl: never })(), unavailable);
  let cancelled = false;
  await assert.rejects(createCodexModelDiscovery(credentials, { timeoutMilliseconds: 20, fetchImpl: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } })) })(), unavailable);
  assert.equal(cancelled, true);
});

test("abort rejects immediately and a late response cannot populate cache", async () => {
  const started = deferred();
  const late = deferred();
  let calls = 0;
  let cancelled = false;
  const discover = createCodexModelDiscovery(credentials, { fetchImpl: async () => {
    if (++calls === 1) { started.resolve(); return late.promise; }
    return response([item("fresh")]);
  } });
  const controller = new AbortController();
  const pending = discover({ signal: controller.signal });
  await started.promise;
  controller.abort();
  await assert.rejects(pending, unavailable);
  late.resolve(new Response(new ReadableStream({ cancel() { cancelled = true; } })));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cancelled, true);
  assert.equal((await discover()).models[0].id, "fresh");
  assert.equal(calls, 2);
});

test("account replacement during fetch and superseded responses cannot commit old metadata", async () => {
  let current = auth();
  const gate = deferred();
  const started = deferred();
  let calls = 0;
  const discover = createCodexModelDiscovery({ getValidCredentials: async () => current }, { fetchImpl: async () => {
    if (++calls === 1) { started.resolve(); return gate.promise; }
    return response([item("new-account-model")]);
  } });
  const old = discover();
  await started.promise;
  current = auth("replacement");
  assert.equal((await discover()).models[0].id, "new-account-model");
  gate.resolve(response([item("old-account-model")]));
  await assert.rejects(old, unavailable);
  assert.equal((await discover()).models[0].id, "new-account-model");
  const switched = createCodexModelDiscovery({ getValidCredentials: async () => current }, { fetchImpl: async () => {
    current = auth("changed-mid-flight");
    return response();
  } });
  await assert.rejects(switched(), unavailable);
});

test("unknown model reasoning reaches Codex request only when verified for current account", async () => {
  const discover = createCodexModelDiscovery(credentials, { fetchImpl: async () => response() });
  const bodies = [];
  const model = createCodexAgentModel({ credentials, model: "fixture-new", reasoning: "high", discoverModels: discover,
    fetchImpl: async (_url, init) => { bodies.push(JSON.parse(init.body)); return new Response('data: {"type":"response.completed","response":{"id":"fixture-response"}}\n\n'); },
  });
  await model.respond(request);
  assert.deepEqual(bodies[0].reasoning, { effort: "high" });
  const snapshot = await discover();
  for (const invalid of [{ ...snapshot, source: "stale" }, { ...snapshot, scope: codexModelScope(auth("other")) }, { ...snapshot, models: [] }]) {
    await assert.rejects(createCodexAgentModel({ credentials, model: "fixture-new", reasoning: "high", discoverModels: async () => invalid,
      fetchImpl: () => assert.fail("unverified reasoning must never reach provider"),
    }).respond(request));
  }
});

test("default effort remains usable and resettable offline; explicit effort fails closed", async () => {
  let discoveryCalls = 0;
  const providers = createBuiltInProviderRegistry({ apiKeyAuth: false, chatgptAuth: { credentials }, chatgptDiscoveryFetch: async () => { discoveryCalls++; throw new Error("offline"); } });
  providers.configureReasoning({ chatgpt: { "fixture-new": "high" } });
  await providers.reasoning("chatgpt", "fixture-new", "default");
  assert.equal(discoveryCalls, 0);
  await assert.rejects(providers.createModel("chatgpt", { model: "fixture-new", reasoning: "high" }).respond(request), unavailable);
  assert.equal(discoveryCalls, 1);
  let body;
  await createCodexAgentModel({ credentials, model: "fixture-new", discoverModels: () => assert.fail("default needs no discovery"),
    fetchImpl: async (_url, init) => { body = JSON.parse(init.body); return new Response('data: {"type":"response.completed","response":{"id":"fixture-response"}}\n\n'); },
  }).respond(request);
  assert.equal(body.reasoning, undefined);
});
