import assert from "node:assert/strict";
import test from "node:test";
import { createExtensionAdapter } from "../../desktop/personal-browser/extension-adapter.mjs";
import { performPageOperation } from "../../desktop/personal-browser/page-operations.mjs";

const origin = "https://site.example.org";
function fixture() {
  let tab = { id: 9, windowId: 3, url: `${origin}/home` };
  let active = true;
  let focused = true;
  let listener;
  let pages = 0;
  let execute = async (options) => [{ frameId: 0, result: { ok: true, url: origin, text: "Visible content" } }];
  const selections = [];
  const events = {};
  for (const name of ["activated", "updated", "removed", "focusChanged"]) {
    let callback;
    events[name] = {
      addListener(fn) { callback = fn; },
      removeListener(fn) { if (callback === fn) callback = undefined; },
      emit(...args) { callback?.(...args); },
      get active() { return callback !== undefined; },
    };
  }
  const browser = {
    action: { onClicked: {
      addListener(fn) { listener = fn; },
      removeListener(fn) { if (listener === fn) listener = undefined; },
    } },
    tabs: {
      async get() { return tab; },
      async query() { return active ? [tab] : [{ id: 15, windowId: 3, url: tab.url }]; },
      onActivated: events.activated, onUpdated: events.updated, onRemoved: events.removed,
    },
    windows: { async get() { return { focused }; }, onFocusChanged: events.focusChanged },
    scripting: { async executeScript(options) { pages++; assert.equal(options.func, performPageOperation); return execute(options); } },
  };
  const adapter = createExtensionAdapter({ browser, allowedOrigins: [origin], onSelection: (value) => selections.push(value) });
  return { adapter, events, selections, get pages() { return pages; }, get listener() { return listener; }, get tab() { return tab; }, set tab(value) { tab = value; }, set active(value) { active = value; }, set focused(value) { focused = value; }, set execute(value) { execute = value; } };
}

test("no operation before explicit extension action; selection exposes only origin and opaque tab ID", async () => {
  const f = fixture();
  await assert.rejects(f.adapter.dispatch({ operation: "read" }), /not activated/);
  await f.listener(f.tab);
  assert.deepEqual(f.selections.at(-1), { tabId: 9, windowId: 3, origin });
  assert.deepEqual(await f.adapter.dispatch({ operation: "read" }), { ok: true, url: origin, text: "Visible content" });
  assert.equal(f.pages, 1);
  f.adapter.dispose();
  assert.equal(f.listener, undefined);
  assert.equal(f.events.activated.active, false);
  assert.equal(f.events.updated.active, false);
  assert.equal(f.events.removed.active, false);
  assert.equal(f.events.focusChanged.active, false);
  await assert.rejects(f.adapter.dispatch({ operation: "read" }), /cancelled/);
});

test("transient tab switch, navigation start, tab close and window change revoke even if state is restored", async () => {
  for (const [event, args] of [
    ["activated", [{ tabId: 15, windowId: 3 }]],
    ["updated", [9, { status: "loading" }]],
    ["updated", [9, { url: `${origin}/next` }]],
    ["removed", [9]],
    ["focusChanged", [5]],
  ]) {
    const f = fixture();
    await f.listener(f.tab);
    f.execute = async () => {
      f.events[event].emit(...args);
      return [{ frameId: 0, result: { ok: true, url: origin, text: "must stay private" } }];
    };
    await assert.rejects(f.adapter.dispatch({ operation: "read" }), /not activated|changed/);
    assert.equal(f.selections.at(-1), null);
    f.adapter.dispose();
  }
});

test("unsafe navigation remains unavailable until pre-request redirect protection exists", async () => {
  const f = fixture();
  await f.listener(f.tab);
  await assert.rejects(f.adapter.dispatch({ operation: "navigate", url: `${origin}/other` }), /unavailable/);
  assert.equal(f.pages, 0);
  f.adapter.dispose();
});

test("only top-frame, exact-origin bounded page results leave the adapter", async () => {
  for (const result of [
    [], [{ frameId: 1, result: { ok: true, url: origin } }],
    [{ frameId: 0, result: { ok: true, url: "https://evil.example.org", text: "private" } }],
    [{ frameId: 0, result: { ok: false, url: origin } }],
    [{ frameId: 0, result: { ok: true, url: origin, text: "x".repeat(16385) } }],
  ]) {
    const f = fixture();
    f.execute = async ({ target }) => {
      assert.deepEqual(target, { tabId: 9, frameIds: [0] });
      return result;
    };
    await f.listener(f.tab);
    await assert.rejects(f.adapter.dispatch({ operation: "read" }), /denied/);
    assert.equal(f.selections.at(-1), null);
    f.adapter.dispose();
  }
});

test("tab switch, redirect, cancellation and revoked selection suppress responses", async () => {
  for (const kind of ["switch", "redirect", "cancel"]) {
    const f = fixture();
    const abort = new AbortController();
    await f.listener(f.tab);
    f.execute = async () => {
      if (kind === "switch") f.active = false;
      if (kind === "redirect") f.tab = { ...f.tab, url: "https://outside.example.org/" };
      if (kind === "cancel") abort.abort();
      return [{ frameId: 0, result: { ok: true, url: origin, text: "must stay private" } }];
    };
    await assert.rejects(f.adapter.dispatch({ operation: "read" }, abort.signal));
    assert.equal(f.selections.at(-1), null);
    f.adapter.dispose();
  }
});
