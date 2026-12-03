import assert from "node:assert/strict";
import test from "node:test";
import { createTabController, resolveBrowser } from "../../desktop/personal-browser/extension-core.mjs";

const chrome = "com.google.Chrome";
const firefox = "org.mozilla.firefox";
const safari = "com.apple.Safari";
const url = "https://site.example.org/page";
function fixture() {
  let tab = { id: 8, windowId: 4, url };
  let activeId = 8;
  let focused = true;
  const status = [];
  const controller = createTabController({
    tabs: {
      async get() { return tab; },
      async query() { return activeId === tab.id ? [tab] : [{ id: activeId, windowId: tab.windowId, url: tab.url }]; },
    },
    windows: { async get() { return { focused }; } },
    allowedOrigins: ["https://site.example.org"],
    onSelection: (selection) => status.push(selection),
  });
  return { controller, status, get tab() { return tab; }, set tab(next) { tab = next; }, set activeId(next) { activeId = next; }, set focused(next) { focused = next; } };
}

test("explicit browser selection honors default browser without Chromium fallback", () => {
  assert.deepEqual(resolveBrowser("default", safari, [chrome, safari]), { bundleId: safari, browser: "safari" });
  assert.deepEqual(resolveBrowser("firefox", chrome, [firefox, chrome]), { bundleId: firefox, browser: "firefox" });
  assert.throws(() => resolveBrowser("default", "com.apple.other", [chrome, safari]), /unsupported/);
  assert.throws(() => resolveBrowser("firefox", chrome, [chrome]), /not installed/);
  assert.throws(() => resolveBrowser("chromium", chrome, [chrome]), /Unsupported/);
});

test("activation is an explicit user gesture on the active allowlisted tab", async () => {
  const fixture1 = fixture();
  fixture1.activeId = 7;
  await assert.rejects(fixture1.controller.attachFromUserGesture(fixture1.tab), /changed/);
  fixture1.activeId = 8;
  await fixture1.controller.attachFromUserGesture(fixture1.tab);
  assert.deepEqual(fixture1.status.at(-1), { tabId: 8, windowId: 4, origin: "https://site.example.org" });
  fixture1.focused = false;
  await assert.rejects(fixture1.controller.current(), /changed/);
  fixture1.focused = true;
  await fixture1.controller.attachFromUserGesture(fixture1.tab);
  fixture1.tab = { ...fixture1.tab, url: "https://evil.example.net/" };
  await assert.rejects(fixture1.controller.current(), /changed/);
  assert.equal(fixture1.status.at(-1), null);
});

test("navigation and sensitive selectors fail before executing, including scheme and sibling host", async () => {
  const f = fixture();
  await f.controller.attachFromUserGesture(f.tab);
  let calls = 0;
  const execute = async () => { calls++; return { url }; };
  for (const target of ["https://site.example.org.evil.net/", "http://site.example.org/", "https://site.example.org@evil.net/"]) {
    await f.controller.attachFromUserGesture(f.tab);
    await assert.rejects(f.controller.run({ operation: "navigate", url: target }, execute), /outside/);
  }
  await f.controller.attachFromUserGesture(f.tab);
  await assert.rejects(f.controller.run({ operation: "fill", selector: "input[name=password]", value: "no" }, execute), /Sensitive/);
  await f.controller.attachFromUserGesture(f.tab);
  await assert.rejects(f.controller.run({ operation: "click", selector: "#card-number" }, execute), /Sensitive/);
  assert.equal(calls, 0);
});

test("a same-origin address change after selection refuses a read before dispatch", async () => {
  const f = fixture(); let calls = 0;
  await f.controller.attachFromUserGesture(f.tab);
  f.tab = { ...f.tab, url: url + "?changed" };
  await assert.rejects(f.controller.run({ operation: "read" }, async () => { calls++; return { url }; }));
  assert.equal(calls, 0);
  assert.equal(f.status.at(-1), null);
});

test("post-action redirect or tab switch suppresses results and revokes selection", async () => {
  for (const kind of ["redirect", "sameOriginRedirect", "switch", "returnedUrl"]) {
    const f = fixture();
    await f.controller.attachFromUserGesture(f.tab);
    await assert.rejects(f.controller.run({ operation: "read" }, async () => {
      if (kind === "redirect") f.tab = { ...f.tab, url: "https://elsewhere.example/" };
      if (kind === "sameOriginRedirect") f.tab = { ...f.tab, url: "https://site.example.org/other" };
      if (kind === "switch") f.activeId = 12;
      return { url: kind === "returnedUrl" ? "https://elsewhere.example/" : url, text: "should not escape" };
    }));
    assert.equal(f.status.at(-1), null);
    await assert.rejects(f.controller.current(), /not activated/);
  }
});

test("revocation during pending activation cannot resurrect a selected tab", async () => {
  let resume;
  const gate = new Promise((resolve) => { resume = resolve; });
  const statuses = [];
  const controller = createTabController({
    tabs: { async get() { return { id: 8, windowId: 4, url }; }, async query() { await gate; return [{ id: 8, windowId: 4, url }]; } },
    windows: { async get() { return { focused: true }; } },
    allowedOrigins: ["https://site.example.org"], onSelection: (selection) => statuses.push(selection),
  });
  const pending = controller.attachFromUserGesture({ id: 8, windowId: 4, url });
  controller.revoke();
  resume();
  await assert.rejects(pending, /changed/);
  await assert.rejects(controller.current(), /not activated/);
  assert.equal(statuses.at(-1), null);
});

test("operation errors revoke access until a fresh user gesture", async () => {
  const f = fixture();
  await f.controller.attachFromUserGesture(f.tab);
  await assert.rejects(f.controller.run({ operation: "click", selector: "a.safe" }, async () => { throw new Error("denied"); }), /denied/);
  await assert.rejects(f.controller.current(), /not activated/);
});

test("requests are serialized and changing selection mid-command suppresses its output", async () => {
  const f = fixture();
  await f.controller.attachFromUserGesture(f.tab);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let started;
  const entered = new Promise((resolve) => { started = resolve; });
  const first = f.controller.run({ operation: "read" }, async () => { started(); await gate; return { url, text: "private text" }; });
  await entered;
  await assert.rejects(f.controller.run({ operation: "read" }, async () => ({ url })), /in progress/);
  f.controller.revoke();
  release();
  await assert.rejects(first, /changed|not activated/);
  assert.equal(f.status.at(-1), null);
});

test("policy rejects private IP, malformed origins and duplicate grants", () => {
  for (const origin of ["https://127.0.0.1", "https://site.example.org:443", "http://site.example.org", "https://site.example.org/path"]) {
    assert.throws(() => createTabController({ tabs: { get() {}, query() {} }, windows: { get() {} }, allowedOrigins: [origin], onSelection() {} }), /Invalid/);
  }
  assert.throws(() => createTabController({ tabs: { get() {}, query() {} }, windows: { get() {} }, allowedOrigins: ["https://site.example.org", "https://site.example.org"], onSelection() {} }), /Duplicate/);
});
