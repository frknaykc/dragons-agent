import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDragonsRuntime } from "../../dist/runtime.js";
import { createSessionStore } from "../../dist/session-store.js";
import { loadDragonsConfig } from "../../dist/config.js";
import { configureProfileReasoning } from "../../dist/reasoning-preferences.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { ProviderRequestFailureBoundary } from "../../dist/provider/compatibility.js";
import { createDesktopSettingsService } from "../../dist/desktop/settings-service.js";

for (const mode of ["ordered", "disabled", "authentication", "stream", "cancel", "continuation"]) {
  test(`Desktop saved fallback reaches restarted runtime: ${mode}`, { timeout: 5_000 }, async (t) => {
    const root = await mkdtemp(join(tmpdir(), "dragons-desktop-fallback-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    t.mock.method(globalThis, "fetch", async () => { throw new Error("Network forbidden"); });
    const calls = [];
    const failure = (status) => {
      const boundary = new ProviderRequestFailureBoundary();
      boundary.httpFailure(status, null);
      return boundary.finish(new Error("fixture unavailable"));
    };
    const descriptor = (id) => ({
      id, label: id, defaultModel: `${id}-model`, credentialRequirement: "none",
      capabilities: { streaming: true, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
      createModel: () => ({ async respond(request, delta) {
        calls.push(id);
        if (id === "primary") {
          if (mode === "stream") delta?.("visible output");
          if (mode === "cancel") { const error = new Error("cancelled"); error.name = "AbortError"; throw error; }
          throw failure(mode === "authentication" ? 401 : 503);
        }
        if (id === "second") throw failure(503);
        return { responseId: "fixture-response", text: "Fallback completed", toolCalls: [] };
      } }),
    });
    const descriptors = ["primary", "second", "third"].map(descriptor);
    const original = createProviderRegistry(descriptors);
    const configPath = join(root, "config.json");
    const service = createDesktopSettingsService({ configPath, profileName: "fixture", providers: original });
    t.after(() => service.close());
    const initial = await service.read();
    const fallback = { enabled: true, consent: "allow-context-sharing", targets: [
      { provider: "second", model: "second-model" }, { provider: "third", model: "third-model" },
    ] };
    const saved = await service.save(initial.revision, JSON.stringify({ appearance: initial.appearance,
      defaults: { provider: "primary", model: "primary-model", reasoning: "default" }, fallback }));
    if (mode === "disabled") await service.save(saved.revision, JSON.stringify({ appearance: saved.appearance, defaults: saved.defaults, fallback: { ...fallback, enabled: false } }));
    // Persistence must not reconfigure the running registry.
    let adoptions = 0;
    const unchanged = original.createModel("primary", {}, async () => { adoptions++; return true; });
    await assert.rejects(unchanged.respond({ toolOutputs: [] }));
    assert.equal(adoptions, 0);
    assert.deepEqual(calls, ["primary"]);
    calls.length = 0;
    const providers = createProviderRegistry(descriptors);
    configureProfileReasoning(providers, await loadDragonsConfig(configPath, providers.ids()), configPath);
    const store = createSessionStore(join(root, "sessions"), { providerIds: providers.ids() });
    const measurements = [];
    const runtime = await createDragonsRuntime({ profileUsage: { recordRun: async r => { measurements.push(r); } }, workingDirectory: root, providerRegistry: providers, sessionStore: store,
      tools: [], memoryDirectory: join(root, "memory"), skillsDirectory: join(root, "skills") });
    t.after(() => runtime.dispose());
    const session = await runtime.createSession({ provider: "primary" });
    if (mode === "continuation") await store.save({ ...await store.load(session.id), continuation: { responseId: "existing" } });
    const run = await runtime.sendUserInput({ sessionId: session.id, content: "fixture request" });
    if (mode === "ordered") {
      await run.result;
      assert.deepEqual(calls, ["primary", "second", "third"]);
      const persisted = await store.load(session.id);
      assert.equal(persisted.provider, "third");
      assert.equal(persisted.model, "third-model");
      assert.deepEqual(measurements.map(r => [r.provider, r.model, r.tokens]), [["third", "third-model", null]]);
    } else {
      await assert.rejects(run.result);
      assert.deepEqual(measurements, []);
      assert.deepEqual(calls, ["primary"]);
      assert.equal((await store.load(session.id)).provider, "primary");
    }
  });
}
