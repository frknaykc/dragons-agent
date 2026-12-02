import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { installReadReview } from "../../desktop/personal-browser/review-entry.mjs";

const origin = "https://site.example.org";
const script = fileURLToPath(new URL("../../scripts/build-personal-browser.mjs", import.meta.url));

test("read review is an explicit Chrome/Firefox-only development build with no native port or default authority", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "dragons-review-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const out = join(tmp, "out");
  const build = spawnSync(process.execPath, [script, out, "--read-review-dev", origin], { encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  assert.deepEqual((await readdir(out)).sort(), ["chrome", "firefox"]);
  for (const id of ["chrome", "firefox"]) {
    const dir = join(out, id);
    const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.permissions, ["activeTab", "scripting"]);
    for (const key of ["host_permissions", "content_scripts", "externally_connectable", "web_accessible_resources"]) assert.equal(manifest[key], undefined);
    const worker = manifest.background.service_worker ?? manifest.background.scripts[0];
    const connected = event();
    const apiName = id === "chrome" ? "chrome" : "browser";

    const old = Object.getOwnPropertyDescriptor(globalThis, apiName);
    try {
      globalThis[apiName] = { runtime: { onConnect: connected } };
      await import(pathToFileURL(join(dir, worker)));
      const port = endpoint(); connected.emit(port);
      assert.equal(port.closed, true);
    } finally { if (old) Object.defineProperty(globalThis, apiName, old); else delete globalThis[apiName]; }
    const html = await readFile(join(dir, manifest.action.default_popup), "utf8");
    assert.match(html, /Uygula/);
    assert.doesNotMatch((await readdir(dir)).join(" "), /extension-adapter|page-operations|popup-pairing/);
    const entry = /<script type="module" src="([^"]+)"/.exec(html)[1];
    const controller = await import(pathToFileURL(join(dir, "review-entry.mjs")));
    await popupRoundTrip(id, await readFile(join(dir, entry), "utf8"), controller.installReadReview);
  }
});

function event() {
  const fns = new Set();
  return { addListener: (f) => fns.add(f), removeListener: (f) => fns.delete(f), emit(...args) { for (const f of [...fns]) f(...args); } };
}
function endpoint() {
  return { onMessage: event(), onDisconnect: event(), frames: [], postMessage(frame) { this.frames.push(frame); },
    disconnect() { this.closed = true; this.onDisconnect.emit(); } };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
const tab = () => ({ id: 8, windowId: 3, active: true, incognito: false, status: "complete", url: `${origin}/private?key=local#here` });
function page(url) {
  const window = { addEventListener() {}, getComputedStyle: () => ({ visibility: "visible" }) };
  window.top = window;
  const state = { walks: 0, text: "Visible text" };
  const document = { visibilityState: "visible", body: {},
    createRange: () => ({ selectNodeContents() {}, getBoundingClientRect: () => ({ width: 30, height: 10 }) }), createTreeWalker() {
    state.walks++;
    const nodes = [["p", state.text], ["textarea", "private field"], ["[data-private]", "private container"], ["p", "sensitive text", "account-token"]].map(([tag, text, label]) => ({
      parentElement: { closest: (css) => css.split(", ").includes(tag), getAttribute: (attr) => attr === "aria-label" ? label : null }, substringData: (a, b) => text.slice(a, b),
    }));
    return { nextNode: () => nodes.shift() };
  } };
  return Object.assign(state, { ctx: vm.createContext({ window, document, location: new URL(url), NodeFilter: { SHOW_TEXT: 4 }, Date }) });
}
function fixture(install = installReadReview, change = () => {}) {
  const t = tab(), host = endpoint(), f = { tab: t, host, focused: true, page: page(t.url), injections: [] };
  const rt = { id: "extension-id", getURL: (file) => `synthetic://extension-id/${file}`, onConnect: event() };
  const b = f.browser = {
    runtime: rt,
    tabs: { get: async () => ({ ...t }), query: async () => [{ ...t }], onUpdated: event(), onActivated: event(), onRemoved: event(), onDetached: event(), onReplaced: event() },
    windows: { get: async () => ({ id: 3, focused: f.focused }), onFocusChanged: event() },
    scripting: { async executeScript({ func, args, target, world }) {
      const expected = f.boundDocument && f.injections.length ? { tabId: 8, documentIds: [f.boundDocument] } : { tabId: 8, frameIds: [0] };
      assert.deepEqual(target, expected); assert.equal(world, "ISOLATED");
      f.injections.push(func.name);
      if (f.before) await f.before(func.name);
      const p = f.page;
      p.ctx.args = args;
      const result = vm.runInContext(`(${func.toString()})(...args)`, p.ctx);
      if (f.after) await f.after(func.name);
      return [{ frameId: 0, result, documentId: f.reportedDocument }];
    } },
  };
  const opts = { browser: b, allowedOrigins: [origin], trustedPort: host }; change(opts);
  f.stop = install(opts);
  f.port = () => Object.assign(endpoint(), { name: "dragons-read-popup", sender: { id: rt.id, url: rt.getURL("review-popup.html") } });
  f.open = async () => { const p = f.port(); rt.onConnect.emit(p); await tick(); return p; };
  return f;
}
async function park(f) {
  const p = await f.open(); assert.equal(p.frames.at(-1).phase, "preview");
  p.onMessage.emit({ type: "select" }); await tick(); assert.equal(p.frames.at(-1).phase, "parked");
  p.disconnect(); return f.host.frames[0].selectionId;
}
async function ready(f) {
  const selectionId = await park(f); f.host.onMessage.emit({ type: "approved-read", selectionId });
  const p = await f.open(); assert.equal(p.frames.at(-1).phase, "review"); return p;
}
function node() {
  const handlers = new Map();
  return { disabled: true, addEventListener: (k, v) => handlers.set(k, v), fire: (k, value) => handlers.get(k)?.(value) };
}
async function popupRoundTrip(id, source, install) {
  const f = fixture(install);
  if (id === "chrome") f.boundDocument = f.reportedDocument = "top-document-id";
  async function open() {
    const elements = Object.fromEntries(["select", "apply", "cancel", "status", "target"].map((k) => [k, node()]));
    const window = node(), document = { ...node(), hasFocus: () => true, visibilityState: "visible", getElementById: (k) => elements[k] };
    const activation = { isActive: true };
    const api = { extension: { getViews: () => [window] }, runtime: { connect({ name }) {
      const p = f.port(), client = endpoint(); p.name = name;
      p.postMessage = (m) => client.onMessage.emit(m); client.postMessage = (m) => p.onMessage.emit(m);
      client.disconnect = () => p.onDisconnect.emit(); f.browser.runtime.onConnect.emit(p); return client;
    } } };
    vm.runInNewContext(source, { window, document, navigator: { userActivation: activation }, [id === "chrome" ? "chrome" : "browser"]: api });
    await tick(); return { ...elements, window, activation };
  }
  try {
    const first = await open(); assert.equal(first.select.disabled, false); assert.equal(first.apply.disabled, true);
    assert.equal(first.target.textContent.includes("private"), false);
    first.select.fire("click", { isTrusted: false }); await tick(); assert.deepEqual(f.host.frames, []);
    first.select.fire("click", { isTrusted: true }); await tick();
    const grant = f.host.frames[0]; assert.deepEqual(grant, { type: "selection", selectionId: grant.selectionId, origin, tabId: 8 });
    first.window.fire("blur"); f.focused = false; f.browser.windows.onFocusChanged.emit(-1);
    f.host.onMessage.emit({ type: "approved-read", selectionId: grant.selectionId }); await tick();
    assert.equal(f.page.walks, 0); f.focused = true; f.browser.windows.onFocusChanged.emit(3);
    const second = await open(); assert.equal(second.apply.disabled, false);
    second.apply.fire("click", { isTrusted: false }); second.activation.isActive = false;
    second.apply.fire("click", { isTrusted: true }); await tick(); assert.equal(f.page.walks, 0);
    second.activation.isActive = true; second.apply.fire("click", { isTrusted: true }); await tick();
    assert.deepEqual(f.host.frames.slice(1), [{ type: "read-result", selectionId: grant.selectionId, text: "Visible text" }]);
    assert.equal(second.apply.disabled, true); second.apply.fire("click", { isTrusted: true });
    f.host.onMessage.emit({ type: "approved-read", selectionId: grant.selectionId }); await tick(); assert.equal(f.page.walks, 1);
  } finally { f.stop(); }
}

test("missing trust, API, or allowed origin and non-popup senders admit no page script", async () => {
  for (const change of [o => delete o.trustedPort, o => delete o.browser.scripting, o => delete o.browser.tabs.onUpdated,
    o => delete o.browser.tabs.onDetached, o => delete o.browser.windows.get, o => { o.allowedOrigins = []; }]) {
    const f = fixture(installReadReview, change);
    try { assert.equal((await f.open()).closed, true); assert.deepEqual(f.injections, []); } finally { f.stop(); }
  }
  for (const edit of [p => { p.sender.tab = {}; }, p => { p.sender.url += "?spoof"; }, p => { p.sender.id = "other"; }, p => { p.name = "host"; }]) {
    const f = fixture(), p = f.port(); edit(p); f.browser.runtime.onConnect.emit(p);
    try { assert.equal(p.closed, true); assert.deepEqual(f.injections, []); } finally { f.stop(); }
  }
});

test("read returns at most 16,384 characters; a private, unlisted or pending tab is never marked", async () => {
  for (const edit of [f => { f.tab.incognito = true; }, f => { f.tab.status = "loading"; }, f => { f.tab.url = "https://other.example.org/path"; }]) {
    const f = fixture(); edit(f);
    try { assert.equal((await f.open()).frames.at(-1).phase, "closed"); assert.deepEqual(f.injections, []); } finally { f.stop(); }
  }
  const f = fixture(); f.page.text = "a".repeat(20_000);
  try {
    const p = await ready(f); p.onMessage.emit({ type: "apply" }); await tick();
    assert.equal(f.host.frames.at(-1).text, "a".repeat(16_384));
  } finally { f.stop(); }
});

test("select and apply both bind the original full address and isolated Document, including same-address reloads without events", async () => {
  for (const stage of ["select", "apply"]) for (const edit of [
    f => { f.tab.url += "x"; }, f => { f.tab.windowId = 4; }, f => { f.tab.incognito = true; }, f => { f.focused = false; },
    f => { f.tab.id++; }, f => { f.page = page(f.tab.url); }, f => { f.page.ctx.location.hash = "same-tab"; },
    f => { f.page.ctx.document.visibilityState = "hidden"; }, f => { f.page.ctx.window.top = {}; },
  ]) {
    const f = fixture();
    try {
      const p = stage === "select" ? await f.open() : await ready(f); edit(f);
      p.onMessage.emit({ type: stage }); await tick(); assert.equal(p.frames.at(-1).phase, "closed");
      assert.equal(f.page.walks, 0); assert.ok(!f.host.frames.some((m) => m.type === "read-result"));
    } finally { f.stop(); }
  }
});

test("no approved read can be fabricated through the popup or generalized to command arguments, replay or a stale selection", async () => {
  for (const bad of [id => ({ type: "approved-read", selectionId: id, selector: "*" }), () => ({ type: "approved-read", selectionId: "old" }),
    id => ({ type: "navigate", selectionId: id }), id => ({ type: "cancel", selectionId: id })]) {
    const f = fixture();
    try {
      const id = await park(f); f.host.onMessage.emit(bad(id)); f.host.onMessage.emit({ type: "approved-read", selectionId: id });
      const p = await f.open(); assert.equal(p.frames.at(-1).phase, "preview");
      p.onMessage.emit({ type: "approved-read", selectionId: id }); await tick(); assert.equal(p.frames.at(-1).phase, "closed");
      assert.deepEqual(f.host.frames.map(m => m.type), ["selection", "revoked"]); assert.equal(f.page.walks, 0);
    } finally { f.stop(); }
  }
  const f = fixture();
  try {
    const p = await f.open(); p.onMessage.emit({ type: "select" }); await tick();
    f.host.onMessage.emit({ type: "approved-read", selectionId: f.host.frames[0].selectionId });
    p.onMessage.emit({ type: "apply" }); await tick(); assert.equal(p.frames.at(-1).phase, "closed"); assert.equal(f.page.walks, 0);
  } finally { f.stop(); }
});

test("navigation at script delivery cannot read a replacement document; cancel/timeout/switch/EOF suppress even an already collected result", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
  for (const reason of ["replace-at-delivery", "url-at-delivery", "expire-at-delivery", "timeout", "host-eof", "cancel", "switch", "reload", "post-read-reload", "popup-eof"]) {
    const f = fixture();
    try {
      const p = await ready(f);
      const late = !reason.endsWith("at-delivery");
      f[late ? "after" : "before"] = (name) => {
        if (name !== "readMarkedDocument") return;
        if (reason === "replace-at-delivery" || reason === "post-read-reload") f.page = page(f.tab.url);
        if (reason === "url-at-delivery") f.page.ctx.location.hash = "changed";
        if (reason === "timeout" || reason === "expire-at-delivery") t.mock.timers.tick(60_000);
        if (reason === "host-eof") f.host.onDisconnect.emit();
        if (reason === "switch") f.browser.tabs.onActivated.emit({ tabId: 12, windowId: 3 });
        if (reason === "reload") f.browser.tabs.onUpdated.emit(8, { status: "loading" });
        if (reason === "cancel") p.onMessage.emit({ type: "cancel" });
        if (reason === "popup-eof") p.disconnect();
      };
      p.onMessage.emit({ type: "apply" }); await tick();
      assert.deepEqual(f.host.frames.map(m => m.type), ["selection", "revoked"], reason);
      if (!late) assert.equal(f.page.walks, 0, reason);
    } finally { f.stop(); }
  }
});
