import assert from "node:assert/strict";
import { linkSync } from "node:fs";
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import vm from "node:vm";
import { AsyncEntry } from "@napi-rs/keyring";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";
import { saveDragonsConfig } from "../../dist/config.js";
import { DesktopBridge, type DesktopBridgeReply, type DesktopLocalControls } from "../../dist/desktop/bridge.js";
import { createDesktopSnapshotHost } from "../../dist/desktop/session-snapshot.js";
import { createDragonsRuntime } from "../../dist/runtime.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createSessionStore } from "../../dist/session-store.js";
import type { SessionSnapshotResult, SessionSnapshotPreview } from "../../dist/session-snapshot-contracts.js";
import type { SessionSnapshotServiceOptions } from "../../dist/session-snapshot-service.js";

function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
function value<T>(reply: DesktopBridgeReply): T { assert.equal(reply.ok, true, JSON.stringify(reply)); if (!reply.ok) throw new Error("outer failure"); return reply.value as T; }
function outer(reply: DesktopBridgeReply, code: string) { assert.equal(reply.ok, false); if (!reply.ok) assert.equal(reply.error.code, code); }
async function fixture(t: TestContext, publication?: SessionSnapshotServiceOptions["publication"]) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "desktop-snapshot-")));
  let sends = 0;
  let respondWait: (() => Promise<void>) | undefined;
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "current", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ respond: async () => { sends++; await respondWait?.(); return { responseId: "fixture-response", text: "done", toolCalls: [] }; } }) }]);
  const store = createSessionStore(join(root, "sessions"), { providerIds: providers.ids() });
  const actualRuntime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: providers, sessionStore: store, tools: [] });
  // The production facade is frozen. A test-only forwarding facade permits
  // controlled admission/status scheduling without replacing the real runtime.
  const runtime = { ...actualRuntime };
  const source = await store.create({ workingDirectory: root, provider: "fixture", model: "old" });
  source.messages = [{ role: "user", content: "historical inert @file(example)", createdAt: source.createdAt }];
  await store.save(source);
  const attached = await runtime.createSession({ provider: "fixture", model: "current" });
  const release = await store.acquireExecution!(source.id);
  const evidence = join(root, "source-evidence"); await writeFile(evidence, "unchanged");
  const before = await readFile(join(root, "sessions", `${source.id}.json`));
  const locks = await readdir(join(root, "sessions"));
  const lockBytes = new Map(await Promise.all(locks.filter(name => name.includes("lock")).map(async name => [name, await readFile(join(root, "sessions", name))] as const)));
  let wait: (() => Promise<void>) | undefined; let allowed = true;
  const host = createDesktopSnapshotHost({ store, workspace: root, profileDirectory: root, publication,
    readPolicy: async () => { await wait?.(); return { defaults: { provider: "fixture", model: "current" }, allowed: allowed ? [{ provider: "fixture", model: "current" }] : [] }; } });
  const local: DesktopLocalControls = { sessionSnapshots: host, sessions: async () => "", auth: async () => "", login: async () => "", logout: async () => "",
    profiles: async () => "", createProfile: async () => "", selectProfile: async () => {}, close: async () => host.close() };
  const bridge = new DesktopBridge(runtime, () => {}, local);
  t.after(async () => { await bridge.close(); await release(); await rm(root, { recursive: true, force: true }); });
  const request = (body: unknown, sessionId: string | null = null) => bridge.request({ type: "session_snapshot", sessionId, content: JSON.stringify(body) });
  const preview = async (sessionId: string | null = null): Promise<SessionSnapshotPreview> => {
    const result = value<SessionSnapshotResult>(await request({ action: "preview", sourceId: source.id, selection: null }, sessionId));
    assert.ok(result.ok && result.action === "preview"); return result.preview;
  };
  const fork = (p: SessionSnapshotPreview, sessionId: string | null = null) => request({ action: "fork", sourceId: source.id, selection: p.selection, expected: p.pin, confirmed: true }, sessionId);
  return { root, store, runtime, source, attached, bridge, host, request, preview, fork, setWait: (fn?: () => Promise<void>) => { wait = fn; }, revoke: () => { allowed = false; },
    setRespondWait: (fn: () => Promise<void>) => { respondWait = fn; },
    async preserved(expectedSends = 0) { assert.deepEqual(await readFile(join(root, "sessions", `${source.id}.json`)), before); assert.equal(await readFile(evidence, "utf8"), "unchanged");
      for (const [name, bytes] of lockBytes) assert.deepEqual(await readFile(join(root, "sessions", name)), bytes); assert.equal(sends, expectedSends); },
  };
}

test("snapshot route requires exact nullable attachment; locked different source forks without attach/send", async t => {
  const f = await fixture(t); const initial = await f.preview();
  outer(await f.request({ action: "preview", sourceId: f.source.id, selection: null }, f.attached.id), "STALE_SESSION");
  value(await f.bridge.request({ type: "resume", sessionId: f.attached.id }));
  outer(await f.fork(initial), "STALE_SESSION");
  const p = await f.preview(f.attached.id); assert.equal(p.selection.model, "current");
  const result = value<SessionSnapshotResult>(await f.fork(p, f.attached.id)); assert.ok(result.ok && result.action === "fork");
  const target = await f.store.load(result.target.id); assert.deepEqual(target?.messages, []); assert.equal(target?.snapshotHistory?.sourceId, f.source.id);
  assert.equal(value<{ session: { id: string } }>(await f.bridge.request({ type: "status" })).session.id, f.attached.id);
  await f.preserved();
});

test("pending preview reserves actual management admission; close cancels delayed inspection", async t => {
  const f = await fixture(t); const entered = deferred(); const gate = deferred();
  f.setWait(async () => { entered.resolve(); await gate.promise; });
  const pending = f.request({ action: "preview", sourceId: f.source.id, selection: null }); await entered.promise;
  outer(await f.bridge.request({ type: "create" }), "BUSY");
  outer(await f.request({ action: "preview", sourceId: f.source.id, selection: null }), "BUSY");
  const closing = f.bridge.close(); gate.resolve();
  const result = value<SessionSnapshotResult>(await pending); assert.equal(result.ok, false); if (!result.ok) assert.ok(["CLOSED", "CANCELLED", "STALE_SESSION"].includes(result.code));
  await closing; await f.preserved();
});

test("same-id reattachment and host sender/navigation invalidation consume old consent", async t => {
  const f = await fixture(t); value(await f.bridge.request({ type: "resume", sessionId: f.attached.id }));
  let p = await f.preview(f.attached.id);
  value(await f.bridge.request({ type: "resume", sessionId: f.attached.id }));
  let result = value<SessionSnapshotResult>(await f.fork(p, f.attached.id)); assert.ok(!result.ok && result.code === "PIN_UNAVAILABLE");
  p = await f.preview(f.attached.id); f.bridge.invalidateSnapshotConsent();
  result = value<SessionSnapshotResult>(await f.fork(p, f.attached.id)); assert.ok(!result.ok && result.code === "PIN_UNAVAILABLE");
  p = await f.preview(f.attached.id); f.revoke();
  result = value<SessionSnapshotResult>(await f.fork(p, f.attached.id)); assert.ok(!result.ok && ["STALE_SESSION", "SELECTION_UNAVAILABLE"].includes(result.code));
  await f.preserved();
});

test("snapshot wire rejects paths, identity, extra fields, hostile getters and oversized content", async t => {
  const f = await fixture(t); const valid = { type: "session_snapshot", sessionId: null, content: JSON.stringify({ action: "preview", sourceId: f.source.id, selection: null }) };
  for (const extra of [{ workspace: f.root }, { receipt: {} }, { identity: {} }, { sourceId: f.source.id }]) outer(await f.bridge.request({ ...valid, ...extra }), "INVALID_MESSAGE");
  outer(await f.bridge.request({ ...valid, content: " ".repeat(4097) }), "INVALID_MESSAGE");
  let reads = 0; outer(await f.bridge.request({ ...valid, get content() { reads++; return valid.content; } }), "INVALID_MESSAGE"); assert.equal(reads, 0);
  await f.preserved();
});

test("known publication survives disconnect; uncertain publication remains distinct without retry", async t => {
  let close: () => void = () => {}; let links = 0;
  const f = await fixture(t, { afterPublication: async () => { close(); throw new Error("sync failure"); } });
  close = () => { void f.bridge.close(); };
  const result = value<SessionSnapshotResult>(await f.fork(await f.preview())); assert.ok(result.ok && result.action === "fork"); assert.equal(result.durability, "unconfirmed");
  assert.ok(await f.store.load(result.target.id)); await f.preserved();
  const g = await fixture(t, { link: (source, target) => { links++; linkSync(source, target); throw new Error("receipt lost"); } });
  const unknown = value<SessionSnapshotResult>(await g.fork(await g.preview())); assert.ok(!unknown.ok && unknown.code === "COMMIT_UNKNOWN");
  assert.equal(links, 1); assert.ok((await readdir(join(g.root, "sessions"))).includes(`${unknown.targetId}.json`)); await g.preserved();
});

test("active actual runtime turn rejects snapshot without touching its source", async t => {
  const f = await fixture(t); const entered = deferred(); const gate = deferred();
  f.setRespondWait(async () => { entered.resolve(); await gate.promise; });
  value(await f.bridge.request({ type: "resume", sessionId: f.attached.id }));
  value(await f.bridge.request({ type: "send", sessionId: f.attached.id, content: "do nothing" }));
  await entered.promise;
  outer(await f.request({ action: "preview", sourceId: f.source.id, selection: null }, f.attached.id), "BUSY");
  await f.preserved(1);
  gate.resolve();
});

test("pending real run admission rejects snapshot; switching away and back cannot revive prior consent", async t => {
  const f = await fixture(t); value(await f.bridge.request({ type: "resume", sessionId: f.attached.id }));
  const p = await f.preview(f.attached.id);
  value(await f.bridge.request({ type: "create", provider: "fixture", model: "current" }));
  value(await f.bridge.request({ type: "resume", sessionId: f.attached.id }));
  const stale = value<SessionSnapshotResult>(await f.fork(p, f.attached.id)); assert.ok(!stale.ok && stale.code === "PIN_UNAVAILABLE");
  const entered = deferred(); const gate = deferred(); const send = f.runtime.sendUserInput.bind(f.runtime);
  t.mock.method(f.runtime, "sendUserInput", async (...args: Parameters<typeof send>) => { entered.resolve(); await gate.promise; return send(...args); });
  const pending = f.bridge.request({ type: "send", sessionId: f.attached.id, content: "do nothing" });
  await entered.promise;
  outer(await f.request({ action: "preview", sourceId: f.source.id, selection: null }, f.attached.id), "BUSY");
  await f.preserved(); gate.resolve(); value(await pending);
});

test("host policy invalidation while selection awaits cannot publish or lend its new identity", async t => {
  const f = await fixture(t); const p = await f.preview(); const entered = deferred(); const gate = deferred();
  f.setWait(async () => { entered.resolve(); await gate.promise; });
  const pending = f.fork(p); await entered.promise; f.host.invalidate(); gate.resolve();
  const result = value<SessionSnapshotResult>(await pending); assert.ok(!result.ok && result.code === "STALE_SESSION");
  assert.equal((await readdir(join(f.root, "sessions"))).filter(name => name.endsWith(".json")).length, 2);
  await f.preserved();
});

test("sender invalidation at the real publication cutoff cancels with no target; postcommit refresh failure is irrelevant", async t => {
  let invalidate: () => void = () => {};
  const f = await fixture(t, { beforeCutoff: async () => { invalidate(); } });
  invalidate = () => f.bridge.invalidateSnapshotConsent();
  const cancelled = value<SessionSnapshotResult>(await f.fork(await f.preview())); assert.ok(!cancelled.ok && cancelled.code === "CANCELLED");
  assert.equal((await readdir(join(f.root, "sessions"))).filter(name => name.endsWith(".json")).length, 2); await f.preserved();
  let breakRefresh: () => void = () => {};
  const g = await fixture(t, { afterPublication: async () => { breakRefresh(); } });
  breakRefresh = () => { t.mock.method(g.runtime, "status", async () => { throw new Error("Refresh unavailable"); }); };
  const committed = value<SessionSnapshotResult>(await g.fork(await g.preview())); assert.ok(committed.ok && committed.action === "fork");
  assert.equal(committed.durability, "confirmed");
  await assert.rejects(g.runtime.status({}), /Refresh unavailable/);
  assert.ok(await g.store.load(committed.target.id)); await g.preserved();
});

test("preload's existing fixed IPC channel carries exact agreed snapshot DTO into the real bridge", async t => {
  const f = await fixture(t); const channels: string[] = []; let exposed!: { request(message: unknown): Promise<DesktopBridgeReply> };
  const source = await readFile(new URL("../../desktop/preload.cjs", import.meta.url), "utf8");
  vm.runInNewContext(source, { window: { addEventListener() {} }, require(name: string) {
    assert.equal(name, "electron"); return { contextBridge: { exposeInMainWorld(name: string, api: typeof exposed) { assert.equal(name, "dragons"); exposed = api; } },
      ipcRenderer: { on() {}, invoke(channel: string, input: unknown) { channels.push(channel); return f.bridge.request(input); } } };
  } });
  assert.deepEqual(Object.keys(exposed), ["request", "events"]);
  const preview = value<SessionSnapshotResult>(await exposed.request({ type: "session_snapshot", sessionId: null,
    content: JSON.stringify({ action: "preview", sourceId: f.source.id, selection: null }) }));
  assert.ok(preview.ok && preview.action === "preview"); assert.deepEqual(channels, ["dragons:request"]); await f.preserved();
});

test("real Desktop host uses current profile defaults, reads CLI-compatible history and revokes profile consent without credentials", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "desktop-snapshot-host-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("Network forbidden"); });
  const native = ["getPassword", "setPassword", "deletePassword"].map(method => t.mock.method(AsyncEntry.prototype, method as "getPassword", async () => { throw new Error("Credentials forbidden"); }));
  const configPath = join(root, "config", "config.json"); const profileName = "b3-snapshot-fixture";
  const profiles = createDragonsProfileStore({ configPath }); const profile = await profiles.create(profileName);
  await saveDragonsConfig({ provider: "local", model: "current-host-model" }, profile.configPath);
  const runtime = await createDesktopRuntime(root, { configPath, profileName });
  const local = desktopLocalControls(runtime)!; const bridge = new DesktopBridge(runtime, () => {}, local); t.after(() => bridge.close());
  const store = createSessionStore(profile.sessionDirectory);
  const missingId = "00000000-0000-4000-8000-000000000001";
  const request = (body: unknown) => bridge.request({ type: "session_snapshot", sessionId: null, content: JSON.stringify(body) });
  const filesBefore = await readdir(root, { recursive: true });
  const missing = value<SessionSnapshotResult>(await request({ action: "preview", sourceId: missingId, selection: null })); assert.ok(!missing.ok);
  assert.deepEqual(await readdir(root, { recursive: true }), filesBefore, "missing source preview initializes no roots");
  const source = await store.create({ workingDirectory: root, provider: "local", model: "old-source-model" });
  source.messages = [{ role: "user", content: "retained context", createdAt: source.createdAt }]; await store.save(source);
  const release = await store.acquireExecution!(source.id); t.after(release);
  const result = value<SessionSnapshotResult>(await request({ action: "preview", sourceId: source.id, selection: null })); assert.ok(result.ok && result.action === "preview");
  assert.deepEqual(result.preview.selection, { provider: "local", model: "current-host-model" });
  const forkBody = { action: "fork", sourceId: source.id, selection: result.preview.selection, expected: result.preview.pin, confirmed: true };
  const fork = value<SessionSnapshotResult>(await request(forkBody)); assert.ok(fork.ok && fork.action === "fork");
  const transcript = await local.sessionManagement!.transcript(fork.target.id);
  assert.deepEqual(transcript.messages, [], "legacy transcript view has no live messages; retained-history UI remains separate work");
  assert.equal((await store.load(fork.target.id))?.snapshotHistory?.sourceId, source.id);
  const p = value<SessionSnapshotResult>(await request({ action: "preview", sourceId: source.id, selection: null })); assert.ok(p.ok && p.action === "preview");
  await local.selectProfile("b3-other-profile");
  const stale = value<SessionSnapshotResult>(await request({ ...forkBody, expected: p.preview.pin })); assert.ok(!stale.ok && stale.code === "PIN_UNAVAILABLE");
  assert.equal(network.mock.callCount(), 0); for (const spy of native) assert.equal(spy.mock.callCount(), 0);
});
