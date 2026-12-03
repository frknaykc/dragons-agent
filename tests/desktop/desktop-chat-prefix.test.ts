import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { linkSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm, readdir, mkdir, rename, writeFile } from "node:fs/promises";
import vm from "node:vm";
import { AsyncEntry } from "@napi-rs/keyring";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";
import { saveDragonsConfig } from "../../dist/config.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { DesktopBridge, type DesktopBridgeReply, type DesktopLocalControls } from "../../dist/desktop/bridge.js";
import { createDesktopSessionService } from "../../dist/desktop/session-service.js";
import { createDragonsRuntime } from "../../dist/runtime.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createSessionStore } from "../../dist/session-store.js";
import type { ChatMessagePresentation, ChatPrefixBranchRequest, ChatPrefixBranchResult } from "../../dist/chat-presentation-contracts.js";
import type { SnapshotPublicationHooks } from "../../dist/session-snapshot-owner.js";

function value<T>(reply: DesktopBridgeReply): T { assert.ok(reply.ok, JSON.stringify(reply)); return reply.value as T; }
function gate() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
type Transcript = { messages: { content: string; id?: string; presentation: ChatMessagePresentation }[] };
async function fixture(t: TestContext, publication?: SnapshotPublicationHooks) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "chat-prefix-")));
  const requests: unknown[] = [];
  let wait: (() => Promise<void>) | undefined;
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "model", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ respond: async request => { requests.push(request); await wait?.(); return { responseId: "fresh-response", text: "answer", toolCalls: [] }; } }) }]);
  const store = createSessionStore(join(root, "sessions"), { providerIds: providers.ids() });
  const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: providers, sessionStore: store, tools: [] });
  const source = await store.create({ workingDirectory: root, provider: "fixture", model: "model" });
  source.messages = ["FIRST", "MIDDLE", "LATER"].map((content, index) => ({ role: index === 1 ? "assistant" : "user", content, createdAt: source.createdAt }));
  source.continuation = { responseId: "forbidden-later-response", providerState: { messages: ["FORBIDDEN_LATER_STATE"] } };
  source.plan = { version: 1, tasks: [{ id: randomUUID(), title: "FORBIDDEN_LATER_PLAN", description: "Source-only authority", status: "IN_PROGRESS", claimToken: randomUUID() }] };
  source.desktop = { title: "FORBIDDEN_LATER_TITLE", tags: ["private"] };
  await store.save(source);
  const service = createDesktopSessionService({ sessions: store, runtime, workingDirectory: root,
    profileDirectory: root, prefixPublication: publication });
  const local: DesktopLocalControls = { sessionManagement: service, sessions: async () => "", auth: async () => "", login: async () => "", logout: async () => "",
    profiles: async () => "", createProfile: async () => "", selectProfile: async () => {}, close: async () => service.close() };
  const bridge = new DesktopBridge(runtime, () => {}, local);
  t.after(async () => { await bridge.close(); await rm(root, { recursive: true, force: true }); });
  value(await bridge.request({ type: "resume", sessionId: source.id }));
  const transcript = () => bridge.request({ type: "session_transcript", sessionId: source.id }).then(reply => value<Transcript>(reply));
  const request = async (index = 1): Promise<ChatPrefixBranchRequest> => {
    const row = (await transcript()).messages[index]!; assert.equal(row.presentation.branch.state, "available");
    if (row.presentation.branch.state !== "available") throw new Error("boundary unavailable");
    return { version: 1, requestId: randomUUID(), expected: row.presentation.branch.binding, confirmed: true };
  };
  const branch = (body: ChatPrefixBranchRequest) => bridge.request({ type: "session_branch_prefix", sessionId: source.id, content: JSON.stringify(body) }).then(reply => value<ChatPrefixBranchResult>(reply));
  return { root, source, store, runtime, bridge, service, transcript, request, branch, requests, setWait: (fn: () => Promise<void>) => { wait = fn; } };
}

test("new committed turns retain host submission/completion timestamps and unique stable identities", async t => {
  const f = await fixture(t); const entered = gate(); const release = gate();
  f.setWait(async () => { entered.resolve(); await release.promise; });
  const start = Date.now();
  const handle = await f.runtime.sendUserInput({ sessionId: f.source.id, content: "new turn" });
  await entered.promise;
  const completionFloor = Date.now(); release.resolve(); await handle.result;
  const saved = (await f.store.load(f.source.id))!;
  const [user, assistant] = saved.messages.slice(-2);
  assert.equal(user!.timeProvenance, "host_submission"); assert.equal(assistant!.timeProvenance, "host_completion");
  assert.ok(Date.parse(user!.createdAt) >= start && Date.parse(user!.createdAt) <= completionFloor);
  assert.ok(Date.parse(assistant!.createdAt) >= completionFloor);
  assert.match(user!.id!, /^[0-9a-f-]{36}$/); assert.notEqual(user!.id, assistant!.id);
  const events = [];
  for await (const event of handle.events) events.push(event);
  const terminal = events.find(event => event.type === "run_completed");
  assert.deepEqual(terminal && "committedMessages" in terminal && terminal.committedMessages, {
    user: { id: user!.id, at: user!.createdAt }, assistant: { id: assistant!.id, at: assistant!.createdAt },
  });
  assert.deepEqual((await f.store.load(f.source.id))!.messages.slice(-2), [user, assistant]);
});

test("inclusive first/middle/final prefix is inert; no auto-run or later continuation, source byte-for-byte unchanged", async t => {
  for (const index of [0, 1, 2]) {
    const f = await fixture(t); const path = join(f.root, "sessions", `${f.source.id}.json`); const before = await readFile(path);
    const body = await f.request(index); const result = await f.branch(body); assert.ok(result.ok);
    assert.equal(f.requests.length, 0); assert.deepEqual(await readFile(path), before);
    const target = (await f.store.load(result.targetId))!;
    assert.deepEqual(target.messages, []); assert.equal(target.continuation, undefined); assert.equal(target.plan, undefined); assert.equal(target.skills, undefined);
    assert.deepEqual(target.snapshotHistory!.messages.map(row => row.content), ["FIRST", "MIDDLE", "LATER"].slice(0, index + 1));
    assert.equal(value<{ session: { id: string } }>(await f.bridge.request({ type: "status" })).session.id, f.source.id);
    const run = await f.runtime.sendUserInput({ sessionId: target.id, content: "explicit next turn", noTools: true }); await run.result;
    const wire = JSON.stringify(f.requests[0]); assert.match(wire, /FIRST/); assert.doesNotMatch(wire, /forbidden-later-response|FORBIDDEN_LATER/);
    if (index < 2) assert.doesNotMatch(wire, /LATER/); if (index === 0) assert.doesNotMatch(wire, /MIDDLE/);
    assert.deepEqual(await readFile(path), before);
  }
});

test("legacy times are honest and locators revision bound; compaction markers cannot branch", async t => {
  const f = await fixture(t); const rows = (await f.transcript()).messages;
  assert.equal(rows[0]!.presentation.time?.provenance, "legacy_completion");
  const old = await f.request();
  await f.store.mutate!(f.source.id, session => ({ ...session, messages: [{ role: "assistant", content: "[Earlier conversation compacted; retained recent messages below.]", createdAt: "bad-date" }, ...session.messages] }));
  const result = await f.branch(old); assert.ok(!result.ok && result.code === "STALE_SOURCE");
  const next = (await f.transcript()).messages;
  assert.equal(next[0]!.presentation.time, null); assert.deepEqual(next[0]!.presentation.branch, { state: "unavailable", reason: "compacted" });
});

test("locked source, stale lifecycle, and forged legacy locator fail closed", async t => {
  const f = await fixture(t); const body = await f.request(); const release = await f.store.acquireExecution!(f.source.id);
  const locked = await f.branch(body); assert.ok(!locked.ok && locked.code === "BUSY"); await release();
  const forged = await f.request(); forged.expected.boundary = { kind: "legacy", locator: randomUUID() };
  const denied = await f.branch(forged); assert.ok(!denied.ok && denied.code === "BOUNDARY_UNAVAILABLE");
  const stale = await f.request(); value(await f.bridge.request({ type: "resume", sessionId: f.source.id }));
  const result = await f.branch(stale); assert.ok(!result.ok && result.code === "STALE_SESSION");
  assert.equal(f.requests.length, 0);
});

test("deduplicated publication and unknown commit never create a second target or remove a committed target", async t => {
  for (const uncertain of [false, true]) {
    let links = 0;
    const f = await fixture(t, { link: (from, to) => { links++; linkSync(from, to); if (uncertain) throw new Error("lost receipt"); } });
    const body = await f.request(); const first = await f.branch(body); const second = await f.branch(body);
    assert.deepEqual(second, first); assert.equal(links, 1);
    assert.ok(first.ok || first.code === "COMMIT_UNKNOWN");
    if (first.ok || first.code === "COMMIT_UNKNOWN") assert.ok(await f.store.load(first.targetId));
    const retry = await f.branch({ ...body, requestId: randomUUID() }); assert.ok(!retry.ok && retry.code === "CONFLICT");
    assert.equal((await readdir(join(f.root, "sessions"))).filter(name => name.endsWith(".json")).length, 2);
  }
});

test("source edits at publication cutoff and attachment invalidation prevent commit", async t => {
  for (const mode of ["mutation", "invalidate"] as const) {
    const entered = gate(); const release = gate();
    const f = await fixture(t, { beforeCutoff: async () => { entered.resolve(); await release.promise; } });
    const pending = f.branch(await f.request()); await entered.promise;
    if (mode === "mutation") { f.source.messages.push({ role: "user", content: "concurrent", createdAt: f.source.createdAt }); await f.store.save(f.source); }
    else f.bridge.invalidateSnapshotConsent();
    release.resolve(); const result = await pending; assert.equal(result.ok, false);
    if (!result.ok) assert.ok(["STALE_SOURCE", "CANCELLED", "STALE_SESSION"].includes(result.code));
    assert.equal((await readdir(join(f.root, "sessions"))).filter(name => name.endsWith(".json")).length, 1);
  }
});

test("close after publication preserves success and unconfirmed durability", async t => {
  let close = () => {};
  const f = await fixture(t, { afterPublication: async () => { close(); throw new Error("sync failure"); } });
  close = () => { void f.bridge.close(); };
  const result = await f.branch(await f.request()); assert.ok(result.ok); assert.equal(result.durability, "unconfirmed");
  assert.ok(await f.store.load(result.targetId)); assert.equal(f.requests.length, 0);
});

test("saved stable message IDs branch; opaque bindings reject renderer authority additions", async t => {
  const f = await fixture(t);
  const run = await f.runtime.sendUserInput({ sessionId: f.source.id, content: "stable turn", noTools: true }); await run.result;
  const body = await f.request(3); assert.equal(body.expected.boundary.kind, "message");
  const malformed = await f.bridge.request({ type: "session_branch_prefix", sessionId: f.source.id, content: JSON.stringify({ ...body, messages: ["forged"] }) });
  assert.ok(!malformed.ok && malformed.error.code === "INVALID_MESSAGE");
  assert.ok((await f.branch(body)).ok);
});

test("bridge active run and prefix publication each exclude competing admission", async t => {
  const entered = gate(); const release = gate();
  const f = await fixture(t); const body = await f.request();
  f.setWait(async () => { entered.resolve(); await release.promise; });
  const run = await f.runtime.sendUserInput({ sessionId: f.source.id, content: "busy", noTools: true });
  await entered.promise;
  const result = await f.branch(body); assert.ok(!result.ok && result.code === "BUSY");
  release.resolve(); await run.result;
  const entered2 = gate(); const release2 = gate();
  const g = await fixture(t, { beforeCutoff: async () => { entered2.resolve(); await release2.promise; } });
  const request = await g.request(); const pending = g.branch(request); await entered2.promise;
  const send = await g.bridge.request({ type: "send", sessionId: g.source.id, content: "must not run" });
  assert.ok(!send.ok && send.error.code === "BUSY");
  const duplicate = await g.bridge.request({ type: "session_branch_prefix", sessionId: g.source.id, content: JSON.stringify(request) });
  assert.ok(!duplicate.ok && duplicate.error.code === "BUSY");
  release2.resolve(); assert.ok((await pending).ok); assert.equal(g.requests.length, 0);
});

test("actual mutation lock and oversized changed source fail without publication", async t => {
  const f = await fixture(t); const body = await f.request();
  const entered = gate(); const release = gate();
  const mutation = f.store.mutate!(f.source.id, async session => { entered.resolve(); await release.promise; return session; });
  await entered.promise; const locked = await f.branch(body); assert.ok(!locked.ok && locked.code === "BUSY"); release.resolve(); await mutation;
  const next = await f.request();
  await writeFile(join(f.root, "sessions", `${f.source.id}.json`), "x".repeat(1_048_577));
  const large = await f.branch(next); assert.ok(!large.ok && large.code === "OVERSIZED_SOURCE");
  assert.equal((await readdir(join(f.root, "sessions"))).filter(name => name.endsWith(".json")).length, 1);
});

test("bounded prefix counters are disclosed before confirmation and match committed history", async t => {
  const f = await fixture(t);
  await f.store.mutate!(f.source.id, session => ({ ...session, messages: Array.from({ length: 90 }, (_, index) => ({ role: "user", content: `row-${index}:` + "z".repeat(200), createdAt: session.createdAt })) }));
  const transcript = (await f.transcript()) as Transcript & { messages: { prefixPreview: { omittedMessages: number; truncatedMessages: number; omittedTextBytes: number } }[] };
  assert.equal(transcript.messages.length, 80);
  const preview = transcript.messages[60]!.prefixPreview; assert.ok(preview.omittedMessages > 0 && preview.omittedTextBytes > 0);
  const result = await f.branch(await f.request(60)); assert.ok(result.ok);
  assert.deepEqual(result.history, { omittedMessages: preview.omittedMessages, truncatedMessages: preview.truncatedMessages, omittedTextBytes: preview.omittedTextBytes });
  const target = (await f.store.load(result.targetId))!; assert.equal(target.snapshotHistory!.messages.length, 40);
  assert.match(target.snapshotHistory!.messages.at(-1)!.content, /^row-70:/); assert.doesNotMatch(JSON.stringify(target), /row-71:/);
});

test("profile/workspace directory replacement invalidates inspected authority", async t => {
  const f = await fixture(t); const body = await f.request(); const old = `${f.root}-old`;
  await rename(f.root, old); await mkdir(f.root); t.after(async () => { await rm(old, { recursive: true, force: true }); });
  const result = await f.branch(body); assert.ok(!result.ok && ["STALE_SOURCE", "UNAVAILABLE"].includes(result.code));
  assert.equal((await readdir(join(old, "sessions"))).filter(name => name.endsWith(".json")).length, 1);
});

test("close before publication and direct service cancellation create no target", async t => {
  const entered = gate(); const release = gate();
  const f = await fixture(t, { beforeCutoff: async () => { entered.resolve(); await release.promise; } });
  const pending = f.branch(await f.request()); await entered.promise; const closing = f.bridge.close(); release.resolve();
  const result = await pending; assert.ok(!result.ok && result.code === "CLOSED"); await closing;
  assert.equal((await readdir(join(f.root, "sessions"))).filter(name => name.endsWith(".json")).length, 1);
  const g = await fixture(t); const lifecycle = randomUUID();
  const service = g.service.prefix({ attachment: () => ({ sessionId: g.source.id, lifecycle }), guard: async () => {} });
  const data = await service.inspect(g.source.id); const boundary = data.metadata[0]!.presentation.branch; assert.equal(boundary.state, "available");
  if (boundary.state !== "available") return;
  const abort = new AbortController(); abort.abort();
  const cancelled = await service.execute({ version: 1, requestId: randomUUID(), expected: boundary.binding, confirmed: true }, abort.signal);
  assert.ok(!cancelled.ok && cancelled.code === "CANCELLED");
});

test("production sandbox preload forwards typed prefix request to the real bridge seam", async t => {
  const f = await fixture(t); let api!: { request(input: unknown): Promise<DesktopBridgeReply> };
  const preload = await readFile(new URL("../../desktop/preload.cjs", import.meta.url), "utf8");
  vm.runInNewContext(preload, { window: { addEventListener() {} }, require: (name: string) => {
    assert.equal(name, "electron"); return { contextBridge: { exposeInMainWorld: (key: string, value: typeof api) => { assert.equal(key, "dragons"); api = value; } },
      ipcRenderer: { on() {}, invoke: (channel: string, input: unknown) => { assert.equal(channel, "dragons:request"); return f.bridge.request(structuredClone(input)); } } };
  } });
  const body = await f.request();
  const result = value<ChatPrefixBranchResult>(await api.request({ type: "session_branch_prefix", sessionId: f.source.id, content: JSON.stringify(body) }));
  assert.ok(result.ok); assert.ok(await f.store.load(result.targetId)); assert.equal(f.requests.length, 0);
});

test("real Desktop host binds prefix to its isolated profile and revokes authority after profile selection", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "chat-prefix-host-"))); t.after(() => rm(root, { recursive: true, force: true }));
  const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("Network forbidden"); });
  const native = ["getPassword", "setPassword", "deletePassword"].map(method => t.mock.method(AsyncEntry.prototype, method as "getPassword", async () => { throw new Error("Credentials forbidden"); }));
  const configPath = join(root, "config", "config.json"); const profileName = "w2-prefix-fixture";
  const profile = await createDragonsProfileStore({ configPath }).create(profileName);
  await saveDragonsConfig({ provider: "local", model: "host-model" }, profile.configPath);
  const runtime = await createDesktopRuntime(root, { configPath, profileName });
  const local = desktopLocalControls(runtime)!; const bridge = new DesktopBridge(runtime, () => {}, local); t.after(() => bridge.close());
  const store = createSessionStore(profile.sessionDirectory); const source = await store.create({ workingDirectory: root, provider: "local", model: "host-model" });
  source.messages = ["FIRST", "LAST"].map(content => ({ role: "user", content, createdAt: source.createdAt })); await store.save(source);
  const original = await readFile(join(profile.sessionDirectory, `${source.id}.json`));
  value(await bridge.request({ type: "resume", sessionId: source.id }));
  const transcript = value<Transcript>(await bridge.request({ type: "session_transcript", sessionId: source.id }));
  const bodies = transcript.messages.map(message => { const branch = message.presentation.branch; assert.equal(branch.state, "available");
    if (branch.state !== "available") throw new Error("Missing prefix authority");
    return { version: 1, requestId: randomUUID(), expected: branch.binding, confirmed: true };
  });
  const request = (body: unknown) => bridge.request({ type: "session_branch_prefix", sessionId: source.id, content: JSON.stringify(body) });
  const result = value<ChatPrefixBranchResult>(await request(bodies[0])); assert.ok(result.ok);
  const target = (await store.load(result.targetId))!; assert.deepEqual(target.messages, []); assert.deepEqual(target.snapshotHistory!.messages, [{ role: "user", content: "FIRST" }]);
  await local.selectProfile("w2-prefix-other");
  const stale = value<ChatPrefixBranchResult>(await request(bodies[1])); assert.ok(!stale.ok && stale.code === "STALE_SESSION");
  assert.deepEqual(await readFile(join(profile.sessionDirectory, `${source.id}.json`)), original);
  assert.equal((await readdir(profile.sessionDirectory)).filter(name => name.endsWith(".json")).length, 2);
  assert.equal(network.mock.callCount(), 0); for (const spy of native) assert.equal(spy.mock.callCount(), 0);
});
