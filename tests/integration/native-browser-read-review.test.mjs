import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { runAgent } from "../../dist/agent.js";
import { openReadReviewHost } from "../../desktop/native-browser/read-review-host.mjs";
import { installReadReview } from "../../desktop/personal-browser/review-entry.mjs";

const origin = "https://www.iana.org";
const target = { browser: "chrome", origin, tabId: 4 };
function event() {
  const listeners = new Set();
  return { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn),
    emit: (value) => { for (const fn of [...listeners]) fn(value); }, count: () => listeners.size };
}
function setup(t) {
  const outgoing = [], onMessage = event(), onDisconnect = event(), controller = new AbortController();
  let sent; const approval = new Promise((resolve) => { sent = resolve; });
  const port = { onMessage, onDisconnect, disconnect: () => onDisconnect.emit(), postMessage(m) { outgoing.push(m); sent(m); } };
  const owner = openReadReviewHost({ port, browser: target.browser, allowedOrigins: [origin], signal: controller.signal });
  t.after(owner.close);
  const selectionId = randomUUID();
  const selection = { type: "selection", selectionId, origin, tabId: target.tabId };
  const result = { type: "read-result", selectionId, text: "Public fixture" };
  return { port, outgoing, approval, owner, controller, selection, result, send: onMessage.emit };
}
function run(tool, authorize, calls = 1) {
  const outputs = [];
  const finished = runAgent({ task: "Read the selected document", tools: [tool], programmaticTools: false, authorize,
    model: { async respond(request) {
      if (!request.previousResponseId) return { responseId: "start", text: "", toolCalls: Array.from({ length: calls }, (_, i) => ({
        callId: `call-${i}`, name: tool.name, arguments: JSON.stringify(target),
      })) };
      outputs.push(...request.toolOutputs); return { responseId: "end", text: "done", toolCalls: [] };
    } } });
  return { outputs, finished };
}

test("runtime and extension exchange a single read only after Apply in a newly opened popup", { timeout: 2000 }, async (t) => {
  const f = setup(t), tick = () => new Promise((resolve) => setImmediate(resolve));
  const peer = { onMessage: event(), onDisconnect: event(), postMessage: f.send };
  f.port.onDisconnect.addListener(() => peer.onDisconnect.emit());
  const send = f.port.postMessage; f.port.postMessage = (m) => { send(m); peer.onMessage.emit(m); };
  const tab = { id: target.tabId, windowId: 9, active: true, incognito: false, status: "complete", url: origin + "/fixture" };
  const runtime = { id: "fixture", getURL: (s) => `synthetic://fixture/${s}`, onConnect: event() };
  let reads = 0;
  const browser = { runtime, tabs: { get: async () => tab, query: async () => [tab], onUpdated: event(), onDetached: event(),
    onRemoved: event(), onActivated: event(), onReplaced: event() }, windows: { get: async () => ({ id: 9, focused: true }), onFocusChanged: event() },
    scripting: { executeScript: async ({ func }) => [{ frameId: 0, result: func.name === "documentMark" ? true : (++reads, "Applied fixture") }] } };
  t.after(installReadReview({ browser, allowedOrigins: [origin], trustedPort: peer }));
  async function popup() {
    const messages = [];
    const p = { name: "dragons-read-popup", sender: { id: runtime.id, url: runtime.getURL("review-popup.html") }, onMessage: event(),
      onDisconnect: event(), postMessage: (m) => messages.push(m.phase), disconnect() { this.onDisconnect.emit(); } };
    runtime.onConnect.emit(p); await tick(); return { p, messages };
  }
  const first = await popup(); assert.deepEqual(first.messages, ["preview"]);
  first.p.onMessage.emit({ type: "select" }); await tick(); assert.equal(first.messages.at(-1), "parked"); first.p.disconnect();
  const tool = await f.owner.tool, r = run(tool, () => true); await f.approval;
  const second = await popup(); assert.deepEqual(second.messages, ["review"]); assert.equal(reads, 0);
  second.p.onMessage.emit({ type: "apply" }); await r.finished;
  assert.equal(reads, 1); assert.match(r.outputs[0].output, /Applied fixture/);
});

test("real runtime requires EXECUTE per call and waits for the selected document's browser result", async (t) => {
  const f = setup(t); f.send(f.selection); const tool = await f.owner.tool;
  await run(tool, () => false).finished; assert.deepEqual(f.outgoing, []);
  let count = 0;
  const r = run(tool, (request) => { assert.equal(request.operation, "EXECUTE"); count++; return "session"; }, 2);
  assert.deepEqual(await f.approval, { type: "approved-read", selectionId: f.selection.selectionId });
  assert.equal(r.outputs.length, 0);
  f.send({ ...f.result, text: "Public fixture password=fixture-only" });
  await r.finished;
  assert.equal(count, 2); assert.equal(f.outgoing.length, 1);
  assert.match(r.outputs[0].output, /Public fixture/); assert.doesNotMatch(r.outputs[0].output, /fixture-only/);
  assert.match(r.outputs[1].output, /unavailable/);
});

test("invalid or replaced selection and unsolicited page data cannot publish a usable tool", async (t) => {
  for (const input of [(f) => f.result, (f) => ({ ...f.selection, origin: origin + "/private" }), (f) => ({ ...f.selection, url: origin })]) {
    const f = setup(t); f.send(input(f)); assert.equal(await f.owner.tool, null);
  }
  const f = setup(t); f.send(f.selection); const tool = await f.owner.tool;
  assert.equal((await tool.execute({ ...target, tabId: 5 })).ok, false);
  f.send({ ...f.selection, selectionId: randomUUID() });
  assert.equal((await tool.execute(target)).ok, false); assert.deepEqual(f.outgoing, []);
});

test("cancel, revoke, disconnect, stale ID and oversized text end the pending read and discard late data", async (t) => {
  for (const cancel of [(f, run) => run.abort(), (f) => f.controller.abort(), (f) => f.port.onDisconnect.emit(),
    (f) => f.send({ type: "revoked", selectionId: f.selection.selectionId }),
    (f) => f.send({ ...f.result, selectionId: randomUUID() }), (f) => f.send({ ...f.result, text: "x".repeat(16385) })]) {
    const f = setup(t); f.send(f.selection); const tool = await f.owner.tool;
    const run = new AbortController(), pending = tool.execute(target, { signal: run.signal });
    await f.approval; cancel(f, run); f.send(f.result);
    assert.deepEqual(await pending, { ok: false, output: "Selected browser read unavailable." });
    assert.equal(f.port.onMessage.count(), 0); assert.equal(f.port.onDisconnect.count(), 0);
  }
});
