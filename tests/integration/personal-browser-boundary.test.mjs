import assert from "node:assert/strict";
import test from "node:test";
import { createExtensionAdapter } from "../../desktop/personal-browser/extension-adapter.mjs";
import { createTabController } from "../../desktop/personal-browser/extension-core.mjs";

const origin = "https://site.example.org";
const tab = { id: 5, windowId: 2, url: `${origin}/home` };
function event() {
  const listeners = new Set();
  return { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn),
    emit: (...args) => Promise.all([...listeners].map((fn) => fn(...args))) };
}
function fixture() {
  let calls = 0;
  const browser = {
    action: { onClicked: event() },
    tabs: { get: async () => tab, query: async () => [tab], onActivated: event(), onRemoved: event(), onUpdated: event() },
    windows: { get: async () => ({ focused: true }), onFocusChanged: event() },
    scripting: { async executeScript() { calls++; return [{ frameId: 0, result: { ok: true, url: origin } }]; } },
  };
  return { browser, get calls() { return calls; } };
}

test("adapter does not inject even same-origin clicks or fills without a pre-request guard", async () => {
  const f = fixture();
  const adapter = createExtensionAdapter({ browser: f.browser, allowedOrigins: [origin], onSelection() {} });
  try {
    await f.browser.action.onClicked.emit(tab);
    for (const command of [{ operation: "click", selector: "a" }, { operation: "fill", selector: "input", value: "x" }]) {
      await assert.rejects(adapter.dispatch(command), /unavailable/);
    }
    assert.equal(f.calls, 0);
  } finally { adapter.dispose(); }
});

test("tab events during pending action activation cannot be undone by stale query results", async () => {
  const { browser } = fixture();
  const statuses = [];
  const adapter = createExtensionAdapter({ browser, allowedOrigins: [origin], onSelection: (s) => statuses.push(s) });
  try {
    let release;
    browser.tabs.query = () => new Promise((resolve) => { release = () => resolve([tab]); });
    const pending = browser.action.onClicked.emit(tab);
    await browser.tabs.onUpdated.emit(tab.id, { status: "loading" });
    release();
    await pending;
    assert.equal(statuses.at(-1), null);
  } finally { adapter.dispose(); }
});

test("re-selecting the same tab does not authorize a prior request's response", async () => {
  const { browser } = fixture();
  const c = createTabController({ ...browser, allowedOrigins: [origin], onSelection() {} });
  await c.attachFromUserGesture(tab);
  await assert.rejects(c.run({ operation: "read" }, async () => {
    c.revoke();
    await c.attachFromUserGesture(tab);
    return { url: origin, text: "prior selection" };
  }), /changed|revoked/);
});
