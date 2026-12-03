import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDragonsConfig, parseDragonsConfig } from "../../dist/config.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createDesktopSettingsService, parseDesktopSettingsInput } from "../../dist/desktop/settings-service.js";

const selection = { provider: "fixture", model: "child", consent: "allow-context-sharing" };
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "dragons-subagent-settings-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let source = "live";
  let discoveries = 0;
  const providers = createProviderRegistry([{
    id: "fixture", label: "Fixture", defaultModel: "main", modelCatalogue: ["main", "child"], credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    discoverModels: async () => { discoveries++; return { source, scope: "fixture", fetchedAt: new Date().toISOString(), models: [
      { id: "dynamic", label: "Dynamic", visible: true, reasoning: [] },
      { id: "hidden", label: "Hidden", visible: false, reasoning: [] },
    ] }; },
    createModel: () => { throw new Error("Settings must not create models"); },
  }]);
  const configPath = join(root, "config.json");
  const options = { configPath, profileName: "fixture", providers };
  const service = createDesktopSettingsService(options);
  t.after(() => service.close());
  return { service, configPath, options, discoveries: () => discoveries, stale: () => { source = "stale"; } };
}
const input = (snapshot, rest = {}) => JSON.stringify({ appearance: snapshot.appearance, defaults: snapshot.defaults, ...rest });

test("subagent settings persist, preserve older clients and clear to inheritance without touching main defaults", async (t) => {
  const f = await fixture(t);
  const initial = await f.service.read();
  assert.equal(initial.subagent, null);
  const saved = await f.service.save(initial.revision, input(initial, { subagent: selection }));
  assert.deepEqual(saved.subagent, selection);
  assert.deepEqual(saved.defaults, initial.defaults);
  assert.deepEqual((await loadDragonsConfig(f.configPath, ["fixture"])).desktop.subagentModel, selection);
  const reopened = createDesktopSettingsService(f.options);
  t.after(() => reopened.close());
  assert.deepEqual((await reopened.read()).subagent, selection);
  const oldClient = await f.service.save(saved.revision, input(saved));
  assert.deepEqual(oldClient.subagent, selection);
  const cleared = await f.service.save(oldClient.revision, input(oldClient, { subagent: null }));
  assert.equal(cleared.subagent, null);
  assert.equal((await loadDragonsConfig(f.configPath, ["fixture"])).desktop.subagentModel, undefined);
  assert.equal(f.discoveries(), 0);
});

test("subagent settings reject invalid consent/shape/model and stale revisions without changing bytes", async (t) => {
  const f = await fixture(t);
  const initial = await f.service.read();
  const saved = await f.service.save(initial.revision, input(initial, { subagent: selection }));
  const bytes = await readFile(f.configPath, "utf8");
  for (const subagent of [{}, [], { ...selection, consent: null }, { ...selection, consent: true },
    { ...selection, model: "bad\nmodel" }, { ...selection, model: "__proto__" }, { ...selection, model: "x".repeat(257) },
    { ...selection, provider: "unknown" }, { ...selection, model: "hidden" }, { ...selection, model: "unknown" },
    { ...selection, endpoint: "https://invalid.example" }]) {
    await assert.rejects(f.service.save(saved.revision, input(saved, { subagent })));
    assert.equal(await readFile(f.configPath, "utf8"), bytes);
  }
  await assert.rejects(f.service.save(initial.revision, input(initial, { subagent: null })), /stale/);
  assert.throws(() => parseDesktopSettingsInput(input(saved, { subagent: { ...selection, consent: null } })));
  assert.equal(await readFile(f.configPath, "utf8"), bytes);
});

test("new subagent models require fresh host discovery; unchanged saved selections survive offline appearance saves", async (t) => {
  const f = await fixture(t);
  const initial = await f.service.read();
  f.stale();
  const subagent = { ...selection, model: "dynamic" };
  await assert.rejects(f.service.save(initial.revision, input(initial, { subagent })), /refresh/i);
  const fresh = await fixture(t);
  const before = await fresh.service.read();
  const saved = await fresh.service.save(before.revision, input(before, { subagent }));
  assert.deepEqual(saved.subagent, subagent);
  fresh.stale();
  const count = fresh.discoveries();
  const preserved = await fresh.service.save(saved.revision, input(saved, { subagent, appearance: { ...saved.appearance, compactLayout: true } }));
  assert.deepEqual(preserved.subagent, subagent);
  assert.equal(fresh.discoveries(), count);
});

test("persisted Desktop subagent configuration rejects malformed selections and unknown Desktop keys", () => {
  const appearance = { compactLayout: false, sidebarRight: false, hudMode: false, sidebarWidth: 224, inspectorWidth: 340 };
  assert.deepEqual(parseDragonsConfig({ desktop: { appearance, subagentModel: selection } }, ["fixture"]).desktop.subagentModel, selection);
  for (const subagentModel of [null, {}, { ...selection, consent: null }, { ...selection, provider: "unknown" }, { ...selection, model: "bad\nmodel" }]) {
    assert.throws(() => parseDragonsConfig({ desktop: { appearance, subagentModel } }, ["fixture"]));
  }
  assert.throws(() => parseDragonsConfig({ desktop: { appearance, subagentModel: selection, extra: true } }, ["fixture"]));
});
