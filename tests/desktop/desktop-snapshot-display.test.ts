import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { DesktopBridge, type DesktopLocalControls } from "../../dist/desktop/bridge.js";
import { createDesktopSessionService } from "../../dist/desktop/session-service.js";
import { createDesktopSnapshotHost } from "../../dist/desktop/session-snapshot.js";
import { createSessionSnapshotService } from "../../dist/session-snapshot-service.js";
import { createSessionStore, type DragonsSession } from "../../dist/session-store.js";
import { createDragonsRuntime } from "../../dist/runtime.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { validateDesktopSnapshotDisplay, DESKTOP_TRANSCRIPT_MAX_RESULT_BYTES, DESKTOP_SNAPSHOT_DISPLAY_MAX_BYTES } from "../../dist/session-snapshot-display-contracts.js";
import { formatSessionSnapshotContext } from "../../dist/session-snapshot-context.js";
import { redactStoredText } from "../../dist/runtime-redaction.js";

function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "snapshot-display-")));
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "current", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => { throw new Error("Display must never create a model"); } }]);
  const store = createSessionStore(join(root, "sessions"), { providerIds: providers.ids() });
  const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: providers, sessionStore: store, tools: [] });
  const source = await store.create({ workingDirectory: root, provider: "fixture", model: "current" });
  source.messages = [{ role: "user", content: "literal @file(/never-read) @url(https://invalid.example) <script> inert", createdAt: source.createdAt }];
  await store.save(source);
  const release = await store.acquireExecution!(source.id);
  const evidence = join(root, "learning-evidence"); await writeFile(evidence, "untouched");
  const identity = {};
  const snapshots = createSessionSnapshotService({ store, workspace: root, profileDirectory: root, identity: () => identity,
    resolveSelection: async () => ({ provider: "fixture", model: "current" }), admit: async () => ({ current: () => true, release() {} }) });
  const preview = await snapshots.execute({ action: "preview", sourceId: source.id, selection: null });
  assert.ok(preview.ok && preview.action === "preview");
  const fork = await snapshots.execute({ action: "fork", sourceId: source.id, selection: preview.preview.selection, expected: preview.preview.pin, confirmed: true });
  assert.ok(fork.ok && fork.action === "fork");
  const target = (await store.load(fork.target.id))!;
  const attached = await runtime.createSession({ provider: "fixture" });
  const host = createDesktopSnapshotHost({ store, workspace: root, profileDirectory: root,
    readPolicy: async () => ({ defaults: { provider: "fixture", model: "current" }, allowed: [{ provider: "fixture", model: "current" }] }) });
  // Forwarding store keeps real persistence, with deterministic scheduling for owned reads only.
  const reads: string[] = []; let wait: (() => Promise<void>) | undefined; let replacement: DragonsSession | undefined;
  const readStore = { ...store, load: async (id: string) => { reads.push(id); const loaded = await store.load(id); await wait?.(); return replacement ?? loaded; } };
  const service = createDesktopSessionService({ sessions: readStore, runtime, workingDirectory: root });
  const local: DesktopLocalControls = { sessionManagement: service, sessionSnapshots: host, sessions: async () => "", auth: async () => "", login: async () => "", logout: async () => "",
    profiles: async () => "", createProfile: async () => "", selectProfile: async () => { host.invalidate(); }, close: async () => { service.close(); host.close(); } };
  const bridge = new DesktopBridge(runtime, () => {}, local);
  assert.equal((await bridge.request({ type: "resume", sessionId: attached.id })).ok, true);
  const files = (await readdir(join(root, "sessions"))).filter(name => name.includes(source.id));
  const bytes = await Promise.all(files.map(name => readFile(join(root, "sessions", name))));
  t.after(async () => { await bridge.close(); snapshots.close(); await release(); await rm(root, { recursive: true, force: true }); });
  return { root, store, runtime, source, target, attached, service, bridge, host, reads,
    wait: (fn?: () => Promise<void>) => { wait = fn; }, replace: (value?: DragonsSession) => { replacement = value; },
    read: () => bridge.request({ type: "session_transcript", sessionId: target.id }),
    async preserved() { for (let i = 0; i < files.length; i++) assert.deepEqual(await readFile(join(root, "sessions", files[i]!)), bytes[i]); assert.equal(await readFile(evidence, "utf8"), "untouched"); },
    async history(contents: string[]) { target.snapshotHistory!.messages = contents.map(content => ({ role: "user", content })); await store.save(target); },
  };
}
function display(value: unknown, id: string) {
  return validateDesktopSnapshotDisplay((value as Record<string, unknown>).snapshotDisplay, id);
}

test("owned service-created empty snapshot displays retained history without source reads, attach or mutation; legacy is absent", async t => {
  const f = await fixture(t); const before = await readFile(join(f.root, "sessions", `${f.target.id}.json`));
  const reply = await f.read(); assert.ok(reply.ok);
  const d = display(reply.value, f.target.id); assert.equal(d.history.state, "present");
  if (d.history.state === "present") {
    assert.match(d.history.text, /@file\(\/never-read\)/); assert.match(d.history.text, /\\u003cscript\\u003e/);
    assert.equal(d.history.displayAdjusted, false); assert.equal(d.history.sourceId, f.source.id);
  }
  assert.deepEqual((reply.value as { messages: unknown[] }).messages, []);
  assert.deepEqual(f.reads, [f.target.id]);
  assert.equal(display(await f.service.transcript(f.attached.id), f.attached.id).history.state, "absent");
  const status = await f.bridge.request({ type: "status" }); assert.ok(status.ok); assert.equal((status.value as { session: { id: string } }).session.id, f.attached.id);
  assert.deepEqual(await readFile(join(f.root, "sessions", `${f.target.id}.json`)), before); await f.preserved();
});

test("clear and reopened store/service retain immutable display while current messages remain separate", async t => {
  const f = await fixture(t); const original = display(await f.service.transcript(f.target.id), f.target.id);
  await f.store.mutate!(f.target.id, session => ({ ...session, messages: [], continuation: undefined }));
  const reopened = createDesktopSessionService({ sessions: createSessionStore(join(f.root, "sessions"), { providerIds: ["fixture"] }), runtime: f.runtime, workingDirectory: f.root });
  try { assert.deepEqual(display(await reopened.transcript(f.target.id), f.target.id), original); } finally { reopened.close(); }
  await f.preserved();
});

test("complete rows redacted before escaping/truncation; Unicode and original versus format losses remain distinct", async t => {
  const f = await fixture(t);
  const rows = ['"'.repeat(3990) + "password=x", "😀\r\n\t" + "<".repeat(3990), "&".repeat(3900)];
  f.target.snapshotHistory!.omittedMessages = 7; f.target.snapshotHistory!.truncatedMessages = 1; f.target.snapshotHistory!.omittedTextBytes = 9;
  // First row intentionally expands beyond 4000 after redaction: that must fail, not be sliced.
  await f.history(rows); await assert.rejects(f.service.transcript(f.target.id));
  rows[0] = '"'.repeat(3800) + "password=x"; await f.history(rows);
  const d = display(await f.service.transcript(f.target.id), f.target.id); assert.equal(d.history.state, "present");
  if (d.history.state === "present") {
    const formatted = formatSessionSnapshotContext({ ...f.target.snapshotHistory!, messages: rows.map(content => ({ role: "user", content: redactStoredText(content) })) }, 0);
    assert.equal(d.history.text, formatted.text); assert.equal(d.history.displayAdjusted, true);
    assert.deepEqual(d.history.sourceOmissions, { omittedMessages: 7, truncatedMessages: 1, omittedTextBytes: 9 });
    assert.deepEqual(d.history.formatOmissions, { omittedMessages: formatted.omittedMessages, truncatedMessages: formatted.truncatedMessages, omittedTextChars: formatted.omittedTextChars });
    assert.ok(formatted.omittedTextChars > 0); assert.doesNotMatch(d.history.text, /password=x/);
    assert.ok(Buffer.byteLength(JSON.stringify(d)) <= DESKTOP_SNAPSHOT_DISPLAY_MAX_BYTES);
  }
  await f.preserved();
});

test("additional whole transcript cap fails entire read without dropping history or raising section bounds", async t => {
  const f = await fixture(t);
  f.target.messages = Array.from({ length: 80 }, () => ({ role: "user", content: "\t".repeat(16000), createdAt: f.target.createdAt }));
  await f.store.save(f.target); let value = await f.service.transcript(f.target.id);
  assert.ok(Buffer.byteLength(JSON.stringify(value)) < DESKTOP_TRANSCRIPT_MAX_RESULT_BYTES);
  assert.ok(value.messages.reduce((sum, row) => sum + row.content.length, 0) <= 96000);
  // Valid persisted timestamps are strings; escaping these must count too, not just content.
  f.target.messages = Array.from({ length: 80 }, () => ({ role: "user", content: "small", createdAt: '"'.repeat(4000) }));
  await f.store.save(f.target); await assert.rejects(f.service.transcript(f.target.id));
  const reply = await f.read(); assert.equal(reply.ok, false); assert.doesNotMatch(JSON.stringify(reply), /snapshotDisplay|sourceDigest|small/);
});

test("full transcript exact byte boundary includes skills, plan, messages and display", async t => {
  const f = await fixture(t);
  f.target.messages = Array.from({ length: 6 }, () => ({ role: "user", content: "a ".repeat(8000), createdAt: "" }));
  f.target.skills = Array.from({ length: 32 }, (_, index) => ({ id: `skill-${index}`, digest: "a".repeat(64), order: index + 1, scope: "USER" }));
  f.target.plan = { version: 1, tasks: Array.from({ length: 100 }, () => ({ id: randomUUID(), title: "界".repeat(200), description: "not in public projection", status: "TODO" })) };
  await f.store.save(f.target);
  const initial = await f.service.transcript(f.target.id);
  assert.equal(initial.skills.length, 32); assert.equal(initial.plan.tasks.length, 100);
  assert.equal(initial.messages.reduce((sum, row) => sum + row.content.length, 0), 96000);
  const bytes = Buffer.byteLength(JSON.stringify(initial));
  f.target.messages[0]!.createdAt = "x".repeat(DESKTOP_TRANSCRIPT_MAX_RESULT_BYTES - bytes);
  await f.store.save(f.target);
  assert.equal(Buffer.byteLength(JSON.stringify(await f.service.transcript(f.target.id))), DESKTOP_TRANSCRIPT_MAX_RESULT_BYTES);
  f.target.messages[0]!.createdAt += "x"; await f.store.save(f.target);
  await assert.rejects(f.service.transcript(f.target.id), /^Error: Session transcript unavailable\.$/);
  await f.preserved();
});

test("visible full-row redaction is adjusted without inventing source/format losses or modifying storage", async t => {
  const f = await fixture(t);
  await f.history(["😀\t\r\n password=synthetic-display-fixture @file(missing)"]);
  const bytes = await readFile(join(f.root, "sessions", `${f.target.id}.json`));
  const d = display(await f.service.transcript(f.target.id), f.target.id); assert.equal(d.history.state, "present");
  if (d.history.state === "present") {
    assert.equal(d.history.displayAdjusted, true); assert.match(d.history.text, /REDACTED/); assert.match(d.history.text, /😀/);
    assert.doesNotMatch(d.history.text, /synthetic-display-fixture/);
    assert.deepEqual(d.history.sourceOmissions, { omittedMessages: 0, truncatedMessages: 0, omittedTextBytes: 0 });
    assert.deepEqual(d.history.formatOmissions, { omittedMessages: 0, truncatedMessages: 0, omittedTextChars: 0 });
  }
  assert.deepEqual(await readFile(join(f.root, "sessions", `${f.target.id}.json`)), bytes);
});

for (const kind of ["mismatch", "corrupt", "missing", "invalid-history", "control", "surrogate"] as const) {
  test(`invalid owned read (${kind}) never returns absent or private content`, async t => {
    const f = await fixture(t);
    if (kind === "mismatch") f.replace({ ...f.target, id: f.attached.id });
    else if (kind === "missing") await rm(join(f.root, "sessions", `${f.target.id}.json`));
    else if (kind === "corrupt") await writeFile(join(f.root, "sessions", `${f.target.id}.json`), "PRIVATE MALFORMED BODY");
    else { const altered = structuredClone(f.target); altered.snapshotHistory!.messages[0]!.content = kind === "control" ? "private\u001b" : kind === "surrogate" ? "private\ud800" : "x".repeat(4001); await writeFile(join(f.root, "sessions", `${f.target.id}.json`), JSON.stringify(altered)); }
    const reply = await f.read(); assert.equal(reply.ok, false); assert.doesNotMatch(JSON.stringify(reply), /private|PRIVATE|snapshotDisplay|absent/); await f.preserved();
  });
}

for (const kind of ["same-id", "switch-back", "profile", "navigation", "service-close", "host-close", "bridge-close"] as const) {
  test(`pending owned transcript is revoked by ${kind} without read admission or body leak`, async t => {
    const f = await fixture(t); const entered = deferred(); const gate = deferred();
    f.wait(async () => { entered.resolve(); await gate.promise; });
    const pending = f.read(); await entered.promise;
    try {
      if (kind === "same-id") assert.equal((await f.bridge.request({ type: "resume", sessionId: f.attached.id })).ok, true);
      else if (kind === "switch-back") { assert.equal((await f.bridge.request({ type: "resume", sessionId: f.target.id })).ok, true); assert.equal((await f.bridge.request({ type: "resume", sessionId: f.attached.id })).ok, true); }
      else if (kind === "profile") f.host.invalidate();
      else if (kind === "navigation") f.bridge.invalidateSnapshotConsent();
      else if (kind === "service-close") f.service.close();
      else if (kind === "host-close") f.host.close();
      else await f.bridge.close();
    } finally { gate.resolve(); }
    const reply = await pending; assert.equal(reply.ok, false); assert.doesNotMatch(JSON.stringify(reply), /snapshotDisplay|literal|sourceId|absent/); await f.preserved();
  });
}
