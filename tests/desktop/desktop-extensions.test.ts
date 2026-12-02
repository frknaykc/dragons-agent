import assert from "node:assert/strict";
import { lstat, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DesktopBridge, type DesktopBridgeReply } from "../../dist/desktop/bridge.js";
import { createExtensionManagementService } from "../../dist/extension-management.js";
import { createDragonsRuntime, type RuntimeSession } from "../../dist/runtime.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createSessionStore } from "../../dist/session-store.js";
import type { SkillHubResult } from "../../dist/extension-management-contracts.js";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";
import { saveDragonsConfig } from "../../dist/config.js";

const value = <T>(reply: DesktopBridgeReply): T => { assert.equal(reply.ok, true, JSON.stringify(reply)); if (!reply.ok) throw Error(); return reply.value as T; };
test("Hub bridge guards attachment, malformed envelopes and busy admission", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-extensions-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  let calls = 0;
  let releaseRun!: () => void; const runGate = new Promise<void>((resolve) => { releaseRun = resolve; });
  const registry = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture-1", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ async respond() { calls++; await runGate; return { text: "done", responseId: "fixture", toolCalls: [] }; } }),
  }]);
  const sessions = createSessionStore(join(root, "sessions"), { providerIds: registry.ids() });
  const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: registry, sessionStore: sessions, tools: [] });
  const skillsHub = createExtensionManagementService(join(root, "skills"));
  const unsupported = async (): Promise<never> => { throw Error("Unused fixture method"); };
  const controls = { skillsHub, sessions: unsupported, auth: unsupported, login: unsupported, logout: unsupported,
    profiles: unsupported, createProfile: unsupported, selectProfile: unsupported, close: skillsHub.close };
  const bridge = new DesktopBridge(runtime, () => {}, controls);
  t.after(() => bridge.close());
  const command = { type: "skills_hub", sessionId: "00000000-0000-0000-0000-000000000001", content: JSON.stringify({ action: "list", source: "bundled", scope: "USER" }) };
  assert.deepEqual(await bridge.request(command), { ok: false, error: { code: "NO_SESSION", message: "Attach a desktop session first." } });
  const session = value<RuntimeSession>(await bridge.request({ type: "create", provider: "fixture" }));
  const stale = await bridge.request(command);
  assert.equal(stale.ok, false); if (!stale.ok) assert.equal(stale.error.code, "STALE_SESSION");
  command.sessionId = session.id;
  assert.equal(value<SkillHubResult>(await bridge.request(command)).ok, true);
  for (const bad of [{ ...command, root }, { ...command, content: "{" }, { ...command, content: JSON.stringify({ action: "list", source: "bundled", scope: "USER", root }) }]) {
    const reply = await bridge.request(bad); assert.equal(reply.ok, false); if (!reply.ok) assert.equal(reply.error.code, "INVALID_MESSAGE");
  }
  assert.equal(calls, 0);
  const pending = bridge.request(command);
  const busy = await bridge.request({ type: "create", provider: "fixture" });
  assert.equal(busy.ok, false); if (!busy.ok) assert.equal(busy.error.code, "BUSY");
  await pending;
  value(await bridge.request({ type: "send", content: "Hold the fixture turn." }));
  const active = await bridge.request(command); assert.equal(active.ok, false); if (!active.ok) assert.equal(active.error.code, "BUSY");
  releaseRun();
  await bridge.close();
  const closed = await bridge.request(command); assert.equal(closed.ok, false); if (!closed.ok) assert.equal(closed.error.code, "CLOSED");
});

test("real Desktop host owns profile-isolated Hub, preserves saved selection and closes service", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-hub-host-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const configPath = join(root, "settings", "config.json");
  const profiles = createDragonsProfileStore({ configPath });
  const alpha = await profiles.create("alpha"); const beta = await profiles.create("beta");
  await saveDragonsConfig({ provider: "local", model: "fixture" }, alpha.configPath);
  const runtime = await createDesktopRuntime(root, { configPath, profileName: "alpha" });
  const controls = desktopLocalControls(runtime); assert.ok(controls?.skillsHub);
  const bridge = new DesktopBridge(runtime, () => {}, controls); t.after(() => bridge.close());
  const session = value<RuntimeSession>(await bridge.request({ type: "create", provider: "local" }));
  const request = async (content: unknown) => value<SkillHubResult>(await bridge.request({ type: "skills_hub", sessionId: session.id, content: JSON.stringify(content) }));
  const preview = await request({ action: "preview", source: "bundled", scope: "USER", id: "quick-notes", version: "1.0.0" });
  assert.ok(preview.ok && preview.action === "preview");
  assert.equal((await request({ action: "install", scope: "USER", target: preview.target, expectedInstalled: null, confirmed: true })).ok, true);
  assert.equal(await readFile(join(alpha.skillsDirectory, "quick-notes", "SKILL.md"), "utf8"), preview.content);
  await assert.rejects(lstat(join(beta.skillsDirectory, "quick-notes")), { code: "ENOENT" });
  const stored = await createSessionStore(alpha.sessionDirectory).load(session.id);
  assert.deepEqual(stored?.skills ?? [], []);
  await bridge.close();
  assert.deepEqual(await controls.skillsHub.request({ action: "list", source: "bundled", scope: "USER" }), { ok: false, error: { code: "CLOSED" } });
});

for (const phase of ["precommit", "committed"] as const) test(`Desktop close drains ${phase} Hub operation and reports its durable outcome`, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-hub-close-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const configPath = join(root, "settings", "config.json");
  const profile = await createDragonsProfileStore({ configPath }).create("fixture");
  await saveDragonsConfig({ provider: "local", model: "fixture" }, profile.configPath);
  const runtime = await createDesktopRuntime(root, { configPath, profileName: "fixture" });
  const controls = desktopLocalControls(runtime); assert.ok(controls?.skillsHub);
  const service = controls.skillsHub;
  let enter!: () => void; const entered = new Promise<void>((resolve) => { enter = resolve; });
  let release!: () => void; const gate = new Promise<void>((resolve) => { release = resolve; });
  controls.skillsHub = {
    async request(input, signal, guard) {
      const result = await service.request(input, signal, async () => {
        if (phase === "precommit") { enter(); await gate; }
        await guard?.();
      });
      if (phase === "committed" && result.ok && result.action === "install") { enter(); await gate; }
      return result;
    },
    async close() { await service.close(); await gate; },
  };
  const bridge = new DesktopBridge(runtime, () => {}, controls);
  t.after(async () => { release(); await bridge.close(); });
  const session = value<RuntimeSession>(await bridge.request({ type: "create", provider: "local" }));
  const inspected = await service.request({ action: "preview", source: "bundled", scope: "USER", id: "quick-notes", version: "1.0.0" });
  assert.ok(inspected.ok && inspected.action === "preview");
  const command = { type: "skills_hub", sessionId: session.id, content: JSON.stringify({ action: "install", scope: "USER", target: inspected.target, expectedInstalled: null, confirmed: true }) };
  const pending = bridge.request(command); await entered;
  let drained = false; const closing = bridge.close().then(() => { drained = true; });
  const rejected = await bridge.request(command); assert.equal(rejected.ok, false); if (!rejected.ok) assert.equal(rejected.error.code, "CLOSED");
  assert.equal(drained, false); release();
  const outcome = value<SkillHubResult>(await pending); await closing;
  if (phase === "committed") {
    assert.ok(outcome.ok && outcome.action === "install");
    assert.equal(await readFile(join(profile.skillsDirectory, "quick-notes", "SKILL.md"), "utf8"), inspected.content);
  } else {
    assert.ok(!outcome.ok && ["CLOSED", "CANCELLED"].includes(outcome.error.code));
    await assert.rejects(lstat(join(profile.skillsDirectory, "quick-notes")), { code: "ENOENT" });
  }
});
