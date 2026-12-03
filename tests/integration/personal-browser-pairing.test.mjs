import assert from "node:assert/strict";
import test from "node:test";
import { openPairing } from "../../desktop/personal-browser/popup-pairing.mjs";

const origin = "https://site.example.org";
function event() {
  const listeners = new Set();
  return { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn),
    emit: (...args) => { for (const fn of [...listeners]) fn(...args); }, get size() { return listeners.size; } };
}
function fixture() {
  const calls = [], frames = [], states = [];
  const tab = { id: 19, windowId: 2, active: true, incognito: false, url: `${origin}/private?not=shared`, title: "private title" };
  const port = { onMessage: event(), onDisconnect: event(), postMessage: (m) => frames.push(m), disconnect() { calls.push("disconnect"); } };
  const browser = {
    runtime: { connectNative(name) { calls.push(name); return port; } },
    tabs: { async get() { return tab; }, async query() { return [tab]; }, onActivated: event(), onUpdated: event(), onRemoved: event(), onDetached: event(), onReplaced: event() },
    windows: { async get() { return { focused: true }; }, onFocusChanged: event() },
  };
  const start = (allowedOrigins = [origin]) => openPairing({ browser, browserId: "chrome", allowedOrigins, render: (phase, target) => states.push([phase, target]) });
  return { calls, frames, states, tab, port, browser, start };
}
const frame = { type: "selection", browser: "chrome", tabId: 19, origin };

test("origin-only preview is local; explicit confirmation opens exactly one fixed status port", async () => {
  const f = fixture();
  const s = f.start();
  await s.ready;
  assert.deepEqual(f.states, [["preview", { origin, tabId: 19, windowId: 2 }]]);
  assert.deepEqual(f.calls, []);
  await Promise.all([s.confirm(), s.confirm()]);
  assert.deepEqual(f.calls, ["org.dragonsagent.personal_browser"]);
  assert.deepEqual(f.frames, [frame]);
  assert.equal(f.states.at(-1)[0], "selected");
  f.browser.tabs.onUpdated.emit(25, { status: "loading" });
  assert.equal(f.states.at(-1)[0], "selected");
  s.cancel(); s.cancel(); await s.confirm();
  assert.deepEqual(f.frames, [frame, { type: "revoked" }]);
  assert.equal(f.calls.filter((call) => call === "disconnect").length, 1);
  assert.deepEqual(f.states.at(-1), ["closed", null]);
  assert.equal(f.browser.tabs.onUpdated.size + f.port.onMessage.size + f.port.onDisconnect.size, 0);
});

test("confirmation rejects a changed path, query or fragment before any navigation event arrives", async () => {
  for (const suffix of ["/next?not=shared", "/private?changed=yes", "/private?not=shared#next"]) {
    const f = fixture(); const s = f.start(); await s.ready;
    f.tab.url = origin + suffix;
    await s.confirm();
    assert.deepEqual(f.calls, []); assert.deepEqual(f.frames, []);
    assert.deepEqual(f.states.at(-1), ["closed", null]);
  }
});

test("private, unlisted, ambiguous or pending pages and empty policy never contact a host", async () => {
  for (const change of [
    (f) => { f.tab.incognito = true; }, (f) => { f.tab.url = "https://different.example.org/private"; },
    (f) => { f.tab.active = false; }, (f) => { f.tab.status = "loading"; }, (f) => { f.tab.pendingUrl = origin; },
    (f) => { f.browser.tabs.query = async () => [f.tab, f.tab]; }, (f) => { f.browser.windows.get = async () => ({ focused: false }); },
    (f) => { f.browser.runtime.connectNative = undefined; }, (f) => { f.browser.tabs.onUpdated = undefined; },
  ]) {
    const f = fixture(); change(f);
    const s = f.start(); await s.ready; await s.confirm();
    assert.deepEqual(f.states.at(-1), ["closed", null]);
    assert.deepEqual(f.calls, []);
  }
  const f = fixture();
  let queried = false; f.browser.tabs.query = () => { queried = true; return []; };
  const s = f.start([]); await s.ready;
  assert.equal(queried, false); assert.deepEqual(f.states.at(-1), ["closed", null]);
});

test("before or after confirmation, navigation, switching, focus loss, replacement and removal invalidate the attempt", async () => {
  for (const after of [false, true]) for (const trigger of [
    (b) => b.tabs.onActivated.emit({ tabId: 20, windowId: 2 }), (b) => b.tabs.onUpdated.emit(19, { url: `${origin}/next` }),
    (b) => b.tabs.onUpdated.emit(19, { status: "loading" }), (b) => b.tabs.onRemoved.emit(19),
    (b) => b.windows.onFocusChanged.emit(-1), (b) => b.tabs.onDetached.emit(19), (b) => b.tabs.onReplaced.emit(21, 19),
  ]) {
    const f = fixture(); const s = f.start(); await s.ready;
    if (after) await s.confirm();
    trigger(f.browser); await s.confirm();
    assert.deepEqual(f.states.at(-1), ["closed", null]);
    assert.deepEqual(f.frames, after ? [frame, { type: "revoked" }] : []);
  }
});

test("cancellation during lookup or final tab verification cannot open a late port", async () => {
  for (const stage of ["lookup", "get", "final"]) {
    const f = fixture(); let release; let entered;
    const started = new Promise((resolve) => { entered = resolve; });
    const gate = new Promise((resolve) => { release = resolve; });
    const wait = async (result) => { entered(); await gate; return result; };
    if (stage === "lookup") f.browser.tabs.query = () => wait([f.tab]);
    if (stage === "get") f.browser.tabs.get = () => wait(f.tab);
    if (stage === "final") f.browser.windows.get = () => wait({ focused: true });
    const s = f.start();
    const pending = stage === "lookup" ? s.ready : s.ready.then(() => s.confirm());
    await started;
    f.browser.tabs.onUpdated.emit(19, { status: "loading" });
    release(); await pending;
    assert.deepEqual(f.states.at(-1), ["closed", null]); assert.deepEqual(f.calls, []);
  }
});

test("missing host, port loss, disconnect, malformed and action frames never authorize work or reconnect", async () => {
  for (const msg of [null, { type: "disconnect" }, { type: "approval", approved: true }, { type: "read" }, { type: "navigate", url: origin }]) {
    const f = fixture(); const s = f.start(); await s.ready; await s.confirm();
    if (msg === null) f.port.onDisconnect.emit(); else f.port.onMessage.emit(msg);
    await s.confirm(); assert.deepEqual(f.states.at(-1), ["closed", null]);
    assert.deepEqual(f.calls, ["org.dragonsagent.personal_browser", "disconnect"]);
  }
  for (const fault of ["connect", "post"]) {
    const f = fixture(); const fail = () => { throw new Error("not available"); };
    if (fault === "connect") f.browser.runtime.connectNative = fail; else f.port.postMessage = fail;
    const s = f.start(); await s.ready; await s.confirm();
    assert.deepEqual(f.states.at(-1), ["closed", null]); assert.deepEqual(f.frames, []);
  }
});
