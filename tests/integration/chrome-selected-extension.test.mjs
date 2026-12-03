import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const root = new URL('../../desktop/personal-browser/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('chrome-pair/manifest.json', root)));
test('install does not grant any sites; the selected read has no page-facing entry point', () => {
  assert.deepEqual(manifest.optional_host_permissions, ['https://*/*']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.externally_connectable, undefined);
  assert.equal(manifest.incognito, 'not_allowed');
  assert.deepEqual(manifest.background, { service_worker: 'read-worker.mjs', type: 'module' });
  assert.ok(!manifest.permissions.includes('tabs'));
});

const dir = await mkdtemp(join(tmpdir(), 'dg-ext-'));
after(() => rm(dir, { force: true, recursive: true }));
await cp(new URL('chrome-pair/', root), dir, { recursive: true });
await cp(new URL('page-operations.mjs', root), join(dir, 'page-operations.mjs'));
const { startReadWorker } = await import(pathToFileURL(join(dir, manifest.background.service_worker)));
const { setupSiteButton, setupLinkButton } = await import(pathToFileURL(join(dir, 'site-popup.mjs')));
const turn = () => new Promise(r => setImmediate(r));
const linkKey = 'desktop-read-installation', installation = '81235f0a-47f5-4b94-912a-21027ef07dc2', hello = { type: 'chrome-read-v2', installation };
const site = 'https://docs.example.org', key = 'read-site:' + site, spec = { origins: [site + '/*'] };
function channel() {
  const fns = new Set();
  return { addListener: f => fns.add(f), removeListener: f => fns.delete(f), fire: (...args) => { for (const f of fns) f(...args); } };
}
function fixture(t, enabled = true) {
  const tab = { id: 7, windowId: 2, active: true, incognito: false, status: 'complete', url: site + '/private-path?secret#anchor' };
  const win = { id: 2, type: 'normal', incognito: false, focused: false };
  const f = { tab, win, ports: [], injections: [], reads: 0, doc: 'top-document', requested: [], grants: enabled ? [...spec.origins] : [], values: enabled ? { [key]: true, [linkKey]: installation } : {} };
  const window = new EventTarget(); window.navigation = new EventTarget(); window.top = window;
  window.location = new URL(tab.url); window.getComputedStyle = () => ({ display: 'block', visibility: 'visible' });
  const el = protectedNode => ({ hidden: false, getAttribute: () => null, closest: () => protectedNode });
  const document = { visibilityState: 'visible', createRange: () => ({ selectNodeContents() {}, getBoundingClientRect: () => ({ width: 10, height: 10 }) }), get body() { f.reads++; return {}; }, createTreeWalker() {
    const nodes = [{ parentElement: el(false), textContent: 'Visible text' }, { parentElement: el(true), textContent: 'PRIVATE-FORM-VALUE' }];
    return { nextNode: () => nodes.shift() };
  } };
  f.page = createContext({ window, document, location: window.location, NodeFilter: { SHOW_TEXT: 4 }, AbortController, Date });
  const b = f.browser = {
    alarms: { onAlarm: channel(), get: async () => f.alarm, clear: async () => { delete f.alarm; }, create: async (name, spec) => { f.alarm = { ...spec, name }; } },
    tabs: { onActivated: channel(), onUpdated: channel(), onRemoved: channel(), onReplaced: channel(), onDetached: channel(), query: async q => q.active && q.windowId === tab.windowId ? [{ ...tab }] : [] },
    windows: { onFocusChanged: channel(), getLastFocused: async () => ({ ...win }) },
    permissions: { onRemoved: channel(), getAll: async () => ({ origins: [...f.grants] }),
      request: async s => { f.requested.push(s); if (!f.refuse) f.grants.push(...s.origins); return !f.refuse; },
      remove: async s => { f.grants = f.grants.filter(p => !s.origins.includes(p)); b.permissions.onRemoved.fire(s); return true; } },
    storage: { onChanged: channel(), local: { get: async () => ({ ...f.values }),
      set: async data => { Object.assign(f.values, data); b.storage.onChanged.fire(data, 'local'); },
      remove: async keys => { for (const k of [keys].flat()) if (Object.hasOwn(f.values, k)) { delete f.values[k]; b.storage.onChanged.fire({ [k]: {} }, 'local'); } } } },
    runtime: { onStartup: channel(), connectNative(name) {
      assert.equal(name, 'org.dragonsagent.desktop_pair');
      const p = { onMessage: channel(), onDisconnect: channel(), sent: [], postMessage(m) { assert.ok(!p.closed); p.sent.push(m); }, disconnect() { p.closed = true; } };
      f.ports.push(p); return p;
    } },
    scripting: { async executeScript(options) {
      f.injections.push(options);
      await f.beforeInjection?.(options);
      const { target, world, func, args } = options;
      assert.equal(world, 'ISOLATED'); assert.equal(target.tabId, 7);
      if (target.documentIds && target.documentIds[0] !== f.doc) throw Error('Document unloaded');
      f.page.args = args;
      const result = runInContext(`(${func.toString()})(...args)`, f.page);
      await f.afterInjection?.(options);
      return [{ frameId: f.frame ?? 0, documentId: f.doc, result }];
    } },
  };
  f.start = () => { t.after(startReadWorker(b)); };
  f.request = async message => { const p = f.ports.at(-1); p.onMessage.fire(message); await turn(); return p.sent.at(-1); };
  return f;
}
async function select(f) {
  await turn();
  const m = await f.request({ type: 'select' });
  assert.equal(m.type, 'selection'); return { type: 'read', selectionId: m.selectionId };
}

test('trusted toolbar gesture grants only the displayed site, and can turn it off again', async t => {
  const f = fixture(t, false); f.start(); await turn();
  async function popup() {
    const activation = { isActive: false }, status = {}, button = { disabled: true, addEventListener: (_, fn) => { button.click = fn; } };
    await setupSiteButton(f.browser, button, status, activation); return { button, activation };
  }
  const { button, activation } = await popup();
  assert.equal(button.textContent, `Enable reads for ${site}`); assert.equal(f.ports.length, 0);
  await button.click({ isTrusted: true }); activation.isActive = true; await button.click({ isTrusted: false });
  assert.deepEqual(f.requested, []); assert.deepEqual(f.values, {});
  await button.click({ isTrusted: true }); await turn();
  assert.deepEqual(f.requested, [spec]); assert.deepEqual(f.values, { [key]: true });
  assert.equal(f.ports.length, 0, 'granting a site never links an installation'); assert.equal(f.reads, 0);
  const next = await popup(); next.activation.isActive = true; await next.button.click({ isTrusted: true }); await turn();
  assert.deepEqual(f.grants, []); assert.deepEqual(f.values, {}); assert.equal(f.ports.length, 0);
});

test('link is an explicit toolbar gesture, not a startup race, site grant, model ID or popup open', async t => {
  const f = fixture(t); delete f.values[linkKey]; f.start(); await turn();
  const button = { disabled: false, addEventListener(_, fn) { this.click = fn; } }, activation = { isActive: false };
  setupLinkButton(f.browser, button, {}, activation);
  await button.click({ isTrusted: true }); activation.isActive = true; await button.click({ isTrusted: false });
  assert.equal(f.ports.length, 0);
  const pending = button.click({ isTrusted: true }), [link] = f.ports;
  const [request] = link.sent; assert.deepEqual(Object.keys(request).sort(), ['installation', 'type']);
  assert.equal(request.type, 'chrome-link-v1'); assert.equal(f.values[linkKey], undefined);
  link.onMessage.fire({ type: 'linked' }); await pending; await turn();
  assert.equal(f.values[linkKey], request.installation); assert.equal(link.closed, true);
  assert.deepEqual(f.ports[1].sent, [{ type: 'chrome-read-v2', installation: request.installation }]);
  assert.deepEqual(f.injections, []);
  const noAck = button.click({ isTrusted: true }); f.ports.at(-1).onDisconnect.fire(); await noAck;
  assert.equal(f.values[linkKey], request.installation);
});

test('no connection on a wildcard alone, ambient exact permission, or stored opt-in without the exact grant', async t => {
  for (const [grants, values] of [[['https://*/*'], {}], [spec.origins, {}], [['https://*/*'], { [key]: true }], [[], { [key]: true }]]) {
    const f = fixture(t, false); Object.assign(f, { grants, values: { ...values, [linkKey]: installation } }); f.start(); await turn(); assert.equal(f.ports.length, 0);
  }
});

test('denied prompt or tab change during grant never enables the site', async t => {
  for (const refusal of [true, false]) {
    const f = fixture(t, false); f.start(); await turn();
    const button = { disabled: true, addEventListener: (_, fn) => { button.click = fn; } };
    await setupSiteButton(f.browser, button, {}, { isActive: true });
    const request = f.browser.permissions.request;
    f.refuse = refusal;
    f.browser.permissions.request = async spec => {
      if (!refusal) f.browser.tabs.onActivated.fire({ tabId: 8 });
      return request(spec);
    };
    await button.click({ isTrusted: true }); await turn();
    assert.deepEqual(f.grants, []); assert.deepEqual(f.values, {}); assert.equal(f.ports.length, 0);
  }
});

test('retry is bounded; periodic MV3 wake reconnects without a toolbar and never restores a ticket', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t); f.start(); const oldRead = await select(f);
  const disconnect = () => f.ports.at(-1).onDisconnect.fire();
  disconnect();
  for (const delay of [1000, 4000, 12000]) {
    const count = f.ports.length;
    t.mock.timers.tick(delay - 1); await turn(); assert.equal(f.ports.length, count);
    t.mock.timers.tick(1); await turn(); assert.equal(f.ports.length, count + 1);
    assert.deepEqual(f.ports.at(-1).sent, [hello]);
    assert.deepEqual(await f.request(oldRead), { type: 'unavailable' }); disconnect();
  }
  t.mock.timers.tick(60000); await turn(); assert.equal(f.ports.length, 4);
  assert.equal(f.alarm.periodInMinutes, 1);
  f.browser.alarms.onAlarm.fire(f.alarm); await turn(); assert.equal(f.ports.length, 5);
  assert.deepEqual(await f.request(oldRead), { type: 'unavailable' }); assert.equal(f.reads, 0);
});

test('switch-and-return while the initial asynchronous selection query is unresolved invalidates it', async t => {
  const f = fixture(t); f.start(); await turn();
  const query = f.browser.tabs.query;
  f.browser.tabs.query = async q => {
    f.browser.tabs.onActivated.fire({ tabId: 8 }); f.browser.tabs.onActivated.fire({ tabId: 7 }); return query(q);
  };
  assert.deepEqual(await f.request({ type: 'select' }), { type: 'unavailable' }); assert.deepEqual(f.injections, []);
});

test('selection describes only the origin; one read routes to the selected document even with Desktop focused', async t => {
  const f = fixture(t); f.start(); const read = await select(f);
  assert.deepEqual(f.ports[0].sent, [hello, { type: 'selection', origin: site, selectionId: read.selectionId }]);
  assert.match(read.selectionId, /^[\da-f-]{36}$/); assert.equal(f.reads, 0);
  f.browser.windows.onFocusChanged.fire(-1);
  assert.deepEqual(await f.request(read), { type: 'result', text: 'Visible text' });
  const count = f.reads; assert.ok(count > 0);
  assert.deepEqual(f.injections[0].target, { tabId: 7, frameIds: [0] });
  for (const injection of f.injections.slice(1)) assert.deepEqual(injection.target, { tabId: 7, documentIds: ['top-document'] });
  assert.deepEqual(await f.request(read), { type: 'unavailable' }); assert.equal(f.reads, count);
});

for (const [reason, change] of Object.entries({
  'tab switch and return': f => { f.browser.tabs.onActivated.fire({ tabId: 8 }); f.browser.tabs.onActivated.fire({ tabId: 7 }); },
  'window switch and return': f => { f.browser.windows.onFocusChanged.fire(4); f.browser.windows.onFocusChanged.fire(2); },
  'last focused window changed silently': f => { f.win.id++; },
  'same-href replacement': f => { f.doc = 'reloaded'; },
  'same-origin different href': f => { f.tab.url += '2'; },
  'changed page href before Chrome metadata caught up': f => { f.page.location.hash = 'other'; },
  'isolated history epoch changed': f => { f.page.window.navigation.dispatchEvent(new Event('currententrychange')); },
  'pending same-href navigation': f => { f.browser.tabs.onUpdated.fire(7, { status: 'loading' }); },
  'incognito tab': f => { f.tab.incognito = true; },
  'incognito window': f => { f.win.incognito = true; },
  'revoked host permission without event': f => { f.grants = []; },
  'missing document id': f => { f.doc = undefined; },
  'subframe': f => { f.frame = 1; },
})) test(`read rejects ${reason} before traversal`, async t => {
  const f = fixture(t); f.start(); const read = await select(f); change(f);
  assert.deepEqual(await f.request(read), { type: 'unavailable' }); assert.equal(f.reads, 0);
});

for (const reason of ['href', 'history', 'deadline']) test(`final isolated injection rejects changed ${reason} before touching the body`, async t => {
  const f = fixture(t); f.start(); const read = await select(f);
  f.beforeInjection = ({ func }) => {
    if (func.name !== 'performPageOperation') return;
    if (reason === 'href') f.page.location.hash = 'changed';
    if (reason === 'history') f.page.window.navigation.dispatchEvent(new Event('currententrychange'));
    if (reason === 'deadline') { const late = Date.now() + 60001; t.mock.method(Date, 'now', () => late); }
  };
  assert.deepEqual(await f.request(read), { type: 'unavailable' }); assert.equal(f.reads, 0);
});

for (const reason of ['permission revocation', 'tab change', 'native disconnect', 'expiry', 'concurrent request']) test(`no text released after ${reason} during read`, async t => {
  const f = fixture(t); f.start(); const read = await select(f);
  f.afterInjection = ({ func }) => {
    if (func.name !== 'performPageOperation') return;
    const p = f.ports[0];
    if (reason === 'permission revocation') f.browser.permissions.onRemoved.fire(spec);
    if (reason === 'tab change') f.browser.tabs.onActivated.fire({ tabId: 8 });
    if (reason === 'native disconnect') p.onDisconnect.fire();
    if (reason === 'concurrent request') p.onMessage.fire({ type: 'select' });
    if (reason === 'expiry') { const late = Date.now() + 60001; t.mock.method(Date, 'now', () => late); }
  };
  await f.request(read); assert.ok(f.reads > 0); assert.ok(!f.ports[0].sent.some(m => m.type === 'result'));
});

test('forbidden tabs and origins never get a selection or a page probe', async t => {
  const f = fixture(t); f.start(); await turn();
  for (const url of ['chrome://settings/', 'file:///tmp/file', 'http://docs.example.org/', 'https://localhost/', 'https://127.0.0.1/',
    'https://x.local/', 'https://x.home.arpa/', 'https://hidden.onion/', 'https://a@docs.example.org/', 'https://docs.example.org:444/', 'https://chromewebstore.google.com/']) {
    f.tab.url = url; const origin = new URL(url).origin; f.values['read-site:' + origin] = true; f.grants.push(origin + '/*');
    assert.deepEqual(await f.request({ type: 'select' }), { type: 'unavailable' });
  }
  assert.deepEqual(f.injections, []);
});

test('malformed requests, wrong IDs and generic commands never read', async t => {
  const f = fixture(t); f.start(); await turn();
  for (const message of [{ type: 'read' }, { type: 'select', tabId: 7 }, { type: 'click' }, { type: 'read', selectionId: 'other' }]) {
    await select(f); assert.deepEqual(await f.request(message), { type: 'unavailable' });
  }
  assert.equal(f.reads, 0);
});
