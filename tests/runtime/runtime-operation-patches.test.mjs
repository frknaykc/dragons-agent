import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createDragonsRuntime, DEFAULT_MAX_RUNTIME_QUEUED_EVENTS } from "../../dist/runtime.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createSessionStore } from "../../dist/session-store.js";
import { createCodingTools } from "../../dist/tools.js";
import { checkpointIo, safeCheckpointIoAvailable } from "../../dist/checkpoint-win32.js";
import { DesktopBridge } from "../../dist/desktop/bridge.js";
import { validateChatOperationProjection, CHAT_OPERATION_MAX_RETAINED_BYTES } from "../../dist/chat-presentation-contracts.js";

const supported = safeCheckpointIoAvailable ? test : test.skip;
const call = (name, args) => ({ callId: randomUUID(), name, arguments: JSON.stringify(args) });
const patches = events => events.filter(event => event.type === "operation_patch").map(event => event.projection);
const lines = projection => projection.changes.files.flatMap(file => file.patch.hunks?.flatMap(hunk => hunk.rows) ?? []);
function checked(projection) {
  const lifecycle = projection.lifecycle ?? randomUUID();
  return validateChatOperationProjection({ ...projection, lifecycle }, { sessionId: projection.sessionId, lifecycle });
}
async function fixture(t, extraTools = []) {
  const root = await mkdtemp(join(tmpdir(), "runtime-operation-patch-"));
  let calls = []; let afterTools = async () => {}; const outputs = [];
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => {
      const hidden = extraTools.filter(tool => calls.some(item => item.name === tool.name));
      const turns = hidden.length ? [hidden.map(tool => call("tool_search", { query: tool.name })),
        [call("tool_describe", { names: hidden.map(tool => tool.name) })], calls] : [calls];
      return { async respond(request) {
        if (turns.length) return { responseId: "fixture", text: "", toolCalls: turns.shift() };
        outputs.push(...request.toolOutputs); await afterTools();
        return { responseId: "done", text: "done", toolCalls: [] };
      } };
    },
  }]);
  const store = createSessionStore(join(root, "sessions"), { providerIds: providers.ids() });
  const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: providers, sessionStore: store,
    tools: [...await createCodingTools(root), ...extraTools], memoryDirectory: join(root, "memory"), skillsDirectory: join(root, "skills") });
  const session = await runtime.createSession({ provider: "fixture" });
  t.after(async () => { await runtime.dispose(); await rm(root, { recursive: true, force: true }); });
  async function collect(run, decision = "allow_once") {
    const events = []; const settled = run.result.then(value => ({ value }), error => ({ error }));
    for await (const event of run.events) {
      events.push(event);
      if (event.type === "approval_requested") {
        if (decision === "cancel") run.cancel();
        else assert.equal(runtime.resolveAuthorization({ runId: run.id, approvalId: event.approvalId, decision }), true);
      }
    }
    return { events, settled: await settled };
  }
  return { root, runtime, session, store, outputs, collect,
    queue(next, after = async () => {}) { calls = next; afterTools = after; },
    send: async (decision) => collect(await runtime.sendUserInput({ sessionId: session.id, content: "perform fixture operations" }), decision),
  };
}

supported("runtime emits historical completion evidence with real correlation, never a later worktree or provider prose", async t => {
  const f = await fixture(t);
  await writeFile(join(f.root, "a.txt"), "historical-zero\r\nTürkçe 🐉\r\n");
  const calls = [call("edit_file", { path: "a.txt", oldText: "historical-zero", newText: "historical-one" }),
    call("edit_file", { path: "a.txt", oldText: "historical-one", newText: "historical-two" })];
  f.queue(calls,
    () => writeFile(join(f.root, "a.txt"), "external-later\n"));
  const { events, settled } = await f.send(); assert.ok(settled.value);
  const [a, b] = patches(events).map(checked);
  assert.equal(patches(events).length, 2);
  assert.deepEqual(lines(a).slice(0, 2).map(row => row.text), ["historical-zero", "historical-one"]);
  assert.deepEqual(lines(b).slice(0, 2).map(row => row.text), ["historical-one", "historical-two"]);
  assert.notEqual(a.operationId, b.operationId); assert.notEqual(a.changes.receiptId, b.changes.receiptId);
  assert.equal(a.runId, b.runId); assert.equal(a.sessionId, f.session.id);
  assert.equal(events.filter(e => e.type === "tool_activity" && e.operationId === a.operationId).length, 4);
  assert.deepEqual(f.outputs.map(output => output.callId), calls.map(item => item.callId));
  assert.doesNotMatch(JSON.stringify(patches(events)), /external-later/);
  assert.equal(await readFile(join(f.root, "a.txt"), "utf8"), "external-later\n");
  assert.doesNotMatch(JSON.stringify(await f.store.load(f.session.id)), /historical-zero|historical-one|historical-two|receiptId|operation_patch/);
});

test("duplicate provider call IDs do not execute or fabricate a second operation receipt", async t => {
  const f = await fixture(t);
  await writeFile(join(f.root, "read.txt"), "read fixture");
  const request = call("read_file", { path: "read.txt" });
  f.queue([request, { ...request }]);
  const { events, settled } = await f.send();
  assert.ok(settled.value);
  assert.match(f.outputs[0].output, /read fixture/);
  assert.equal(events.filter(event => event.type === "tool_activity" && event.phase === "completed").length, 1);
  assert.equal(patches(events).length, 1);
  checked(patches(events)[0]);
  assert.match(f.outputs[1].output, /Duplicate tool call ID rejected/);
});

supported("denial, cancellation, invalid edits and untracked MCP-like tools cannot fabricate a patch", async t => {
  let executions = 0;
  const f = await fixture(t, [{ name: "fixture_mcp", operation: "EXECUTE", description: "fixture", inputSchema: { type: "object", properties: {} },
    async execute() { executions++; return { ok: true, output: "Checkpoint cp-fiction: changed", changedPaths: ["pretend.txt"],
      operationChanges: { state: "available", files: [] } }; } }]);
  f.queue([call("write_file", { path: "denied.txt", content: "not written" })]);
  const denied = patches((await f.send("deny")).events).map(checked);
  assert.equal(denied[0].completion, "denied"); assert.equal(denied[0].changes.state, "unavailable");
  await assert.rejects(readFile(join(f.root, "denied.txt")), { code: "ENOENT" });
  const cancelled = await f.send("cancel"); assert.ok(cancelled.settled.error);
  assert.equal(checked(patches(cancelled.events)[0]).completion, "cancelled");
  await writeFile(join(f.root, "a.txt"), "old");
  f.queue([call("edit_file", { path: "a.txt", oldText: "absent", newText: "new" }), call("fixture_mcp", {})]);
  const failures = patches((await f.send()).events).map(checked).slice(-2);
  assert.equal(failures[0].completion, "failed"); assert.deepEqual(failures[0].changes, { state: "unavailable", reason: "unavailable" });
  assert.equal(failures[1].completion, "success"); assert.deepEqual(failures[1].changes, { state: "unavailable", reason: "not_tracked" });
  assert.equal(executions, 1);
});

supported("partial structural writes publish verified prefix only and mark uncertain paths", async t => {
  const f = await fixture(t); await mkdir(join(f.root, "nested"));
  for (const path of ["first", "second"]) await writeFile(join(f.root, "nested", path), "before\n");
  f.queue([call("apply_patch", { patch: ["first", "second"].map(path => `--- a/nested/${path}\n+++ b/nested/${path}\n@@ -1 +1 @@\n-before\n+after\n`).join("") })]);
  const original = checkpointIo.write; let writes = 0;
  const mock = t.mock.method(checkpointIo, "write", (fd, bytes, offset, length, position) => {
    if (++writes === 2) { original(fd, Buffer.from("PART"), 0, 4, 0); throw new Error("fixture partial write"); }
    return original(fd, bytes, offset, length, position);
  });
  t.after(() => mock.mock.restore());
  const { events } = await f.send(); const projection = checked(patches(events)[0]);
  assert.equal(projection.completion, "partial"); assert.equal(projection.changes.uncertainPaths, true);
  assert.deepEqual(projection.changes.files.map(file => file.path), ["nested/first"]);
  assert.doesNotMatch(JSON.stringify(projection), /PART|nested\/second/);
  assert.equal(await readFile(join(f.root, "nested/second"), "utf8"), "PARTre\n");
  assert.match(events.find(e => e.type === "tool_activity" && e.phase === "completed").output, /uncertain paths/);
});

supported("cancellation after a verified write retains its receipt without changing cancelled-run semantics", async t => {
  const f = await fixture(t); await mkdir(join(f.root, "nested"));
  f.queue([call("write_file", { path: "nested/a", content: "completed before cancellation\n" })]);
  const original = checkpointIo.write; let cancel = () => assert.fail("run not admitted");
  const mock = t.mock.method(checkpointIo, "write", (...args) => { const count = original(...args); cancel(); return count; });
  t.after(() => mock.mock.restore());
  const run = await f.runtime.sendUserInput({ sessionId: f.session.id, content: "perform fixture write" }); cancel = () => run.cancel();
  const { events, settled } = await f.collect(run); assert.ok(settled.error);
  const projection = checked(patches(events)[0]); assert.equal(projection.completion, "cancelled");
  assert.equal(projection.changes.state, "available");
  assert.equal(lines(projection)[0].text, "completed before cancellation");
  assert.equal(events.some(event => event.type === "tool_activity" && event.phase === "completed"), false);
  assert.equal(events.at(-1).type, "run_cancelled");
});

supported("Desktop supplies attachment lifecycle, correlates operation events and invalidates a same-ID reattach", async t => {
  const f = await fixture(t); let pending = []; let wake;
  const bridge = new DesktopBridge(f.runtime, event => { pending.push(event); wake?.(); });
  t.after(() => bridge.close());
  assert.equal((await bridge.request({ type: "resume", sessionId: f.session.id })).ok, true);
  async function send() {
    assert.equal((await bridge.request({ type: "send", sessionId: f.session.id, content: "perform fixture write" })).ok, true);
    const events = [];
    for (;;) {
      if (!pending.length) await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("bridge stalled")), 10_000);
        wake = () => { clearTimeout(timer); resolve(); };
      });
      wake = undefined; const event = pending.shift(); events.push(event);
      if (event.type === "approval_requested") assert.equal((await bridge.request({ type: "approve", sessionId: f.session.id,
        runId: event.runId, approvalId: event.approvalId, decision: "allow_once" })).ok, true);
      if (event.type === "run_completed") {
        const projection = patches(events).map(checked)[0];
        assert.equal(events[0].type, "run_started");
        assert.equal(events[0].operationLifecycle, projection.lifecycle);
        return projection;
      }
      assert.notEqual(event.type, "run_failed"); assert.notEqual(event.type, "run_cancelled");
    }
  }
  f.queue([call("write_file", { path: "a.txt", content: "first\n" })]); const a = await send();
  f.queue([call("write_file", { path: "a.txt", content: "second\n" })]); const b = await send();
  assert.ok(a.lifecycle); assert.equal(b.lifecycle, a.lifecycle); assert.notEqual(a.runId, b.runId);
  assert.equal((await bridge.request({ type: "resume", sessionId: f.session.id })).ok, true);
  const c = await send(); assert.notEqual(c.lifecycle, a.lifecycle);
  assert.throws(() => validateChatOperationProjection(a, { sessionId: f.session.id, lifecycle: c.lifecycle }));
});

test("slow-client runtime presentation pressure preserves lifecycle and marks bounded omissions", async t => {
  let executions = 0;
  const f = await fixture(t, [{ name: "fixture_read", operation: "READ", description: "fixture", inputSchema: { type: "object", properties: {} },
    async execute() { executions++; return { ok: true, output: "read fixture" }; } }]);
  f.queue(Array.from({ length: 80 }, () => call("fixture_read", {})));
  const run = await f.runtime.sendUserInput({ sessionId: f.session.id, content: "perform fixture reads" });
  await run.result; const events = []; for await (const event of run.events) events.push(event);
  assert.equal(executions, 80);
  assert.ok(patches(events).length > 0);
  for (const projection of patches(events)) assert.equal(checked(projection).completion, "success");
  assert.ok(events.length <= DEFAULT_MAX_RUNTIME_QUEUED_EVENTS);
  assert.ok(patches(events).length <= 60);
  assert.ok(Buffer.byteLength(JSON.stringify(patches(events))) <= CHAT_OPERATION_MAX_RETAINED_BYTES);
  assert.ok(events.some(event => event.type === "event_stream_truncated"));
  assert.equal(events[0].type, "run_started"); assert.equal(events.at(-1).type, "run_completed");
});
