import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { startSessionWorker } from '../../desktop/chrome-session-extension/session-worker.mjs';
import { setupPopup } from '../../desktop/chrome-session-extension/popup.mjs';

const ext = new URL('../../desktop/chrome-session-extension/', import.meta.url);
const flush = () => new Promise(resolve => setImmediate(resolve));
function signal() {
  const callbacks = new Set();
  return { addListener: fn => callbacks.add(fn), fire: (...args) => { for (const fn of callbacks) fn(...args); } };
}
function fixture(t, href = 'https://www.google.com/') {
  const f = { doc: 'document-1', calls: [], navigations: [], links: [], badge: '' };
  const dom = new JSDOM('<body><p>Public text</p><form>Private form</form><div data-private>Private block</div><aside id="account-token"><b>Private token</b></aside><input value="input value"><div hidden>Hidden</div></body>', { url: href, pretendToBeVisual: true, runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const w = dom.window;
  f.document = w.document;
  f.navigateHistory = () => w.navigation.dispatchEvent(new w.Event('currententrychange'));
  w.navigation = new w.EventTarget();
  w.Range.prototype.getBoundingClientRect = () => ({ width: 30, height: 10 });
  const tab = f.tab = { id: 7, windowId: 2, active: true, incognito: false, status: 'complete', url: href };
  f.win = { id: 2, incognito: false, focused: true, type: 'normal' };
  const api = f.api = {
    runtime: { id: 'test-extension', getURL: file => `chrome-extension://test-extension/${file}`, onConnect: signal() },
    tabs: { onActivated: signal(), onRemoved: signal(), onUpdated: signal(), onDetached: signal(), onReplaced: signal(), query: async q => q.active && q.windowId === f.win.id ? [{ ...tab }] : [] },
    windows: { getLastFocused: async () => ({ ...f.win }), onFocusChanged: signal() },
    action: { async setBadgeText({ text }) { f.badge = text; } },
    scripting: { async executeScript({ target, world, func, args }) {
      assert.equal(world, 'ISOLATED'); assert.equal(target.tabId, 7);
      f.calls.push(target); await f.before?.(args);
      if (target.documentIds && target.documentIds[0] !== f.doc) throw Error('gone');
      // Only location.assign is simulated; the actual serialized page function runs in a different realm.
      const pageLocation = new URL(w.location.href);
      pageLocation.assign = url => f.navigations.push(String(url));
      const invoke = w.Function('location', 'args', `return (${func})(...args)`);
      const result = invoke(pageLocation, args);
      await f.after?.(args);
      return [{ documentId: f.doc, frameId: 0, result }];
    } },
  };
  startSessionWorker(api, async (ticket, handle, close) => {
    assert.equal(ticket, 'opaque-card'); const link = { handle, close }; f.links.push(link); return link;
  });
  f.open = (overrides = {}) => {
    const port = { name: 'session-popup', sender: { id: api.runtime.id, url: api.runtime.getURL('popup.html') }, onMessage: signal(), onDisconnect: signal(), sent: [], postMessage(m) { this.sent.push(m); }, disconnect() { this.onDisconnect.fire(); }, ...overrides };
    api.runtime.onConnect.fire(port); return f.port = port;
  };
  f.ui = async m => { f.port.onMessage.fire(m); await flush(); return f.state(); };
  f.state = () => f.port.sent.at(-1);
  f.start = async () => { f.open(); await f.ui({ type: 'pair', ticket: 'opaque-card' }); };
  f.remote = m => f.links.at(-1).handle(m);
  f.select = async () => {
    if (f.state()?.phase !== 'preview') await f.ui({ type: 'preview' });
    const preview = f.state(); assert.equal(preview.phase, 'preview');
    await f.ui({ type: 'share', token: preview.token });
    const s = await f.remote({ type: 'select' }); assert.ok(s); return s;
  };
  t.after(() => f.links.at(-1)?.close());
  return f;
}

test('stable opt-in manifest: no ambient host grants, content scripts, storage or external messages', async () => {
  const m = JSON.parse(await readFile(new URL('manifest.json', ext)));
  const id = createHash('sha256').update(Buffer.from(m.key, 'base64')).digest('hex').slice(0, 32).replace(/./g, h => String.fromCharCode(97 + parseInt(h, 16)));
  assert.equal(id, 'amfjdmfjknepnkjfafgijjdfnebbjepd'); assert.deepEqual(m.permissions.sort(), ['activeTab', 'scripting']);
  for (const k of ['optional_host_permissions', 'host_permissions', 'content_scripts', 'externally_connectable', 'web_accessible_resources']) assert.equal(m[k], undefined);
  assert.equal(m.incognito, 'not_allowed'); assert.match(m.content_security_policy.extension_pages, /connect-src http:\/\/127\.0\.0\.1:\* ws:\/\/127\.0\.0\.1:\*(?:;|$)/);
});

test('only a popup share authorizes one document: popup can close, Desktop can focus, read consumes it', async t => {
  const f = fixture(t); await f.start();
  assert.equal(await f.remote({ type: 'select' }), null);
  const selected = await f.select(); assert.deepEqual(Object.keys(selected).sort(), ['origin', 'selectionId']); assert.equal(selected.origin, 'https://www.google.com');
  f.port.disconnect(); f.api.windows.onFocusChanged.fire(-1); f.win.focused = false;
  const read = { type: 'read', selectionId: selected.selectionId };
  assert.equal(await f.remote(read), 'Public text'); assert.equal(await f.remote(read), null); assert.equal(await f.remote({ type: 'select' }), null);
  assert.ok(f.calls.slice(1).every(c => c.documentIds?.[0] === f.doc));
});

test('exact query reviewed in a reopened popup; approve once, fixed destination, never automatically read results', async t => {
  const f = fixture(t); await f.start(); const { selectionId } = await f.select(); f.port.disconnect();
  const query = 'Dragons & "a/#"'; const p = f.remote({ type: 'google', selectionId, query }); await flush();
  assert.deepEqual(f.navigations, []); assert.ok(f.badge);
  f.open(); await flush(); const view = f.state(); assert.equal(view.phase, 'review'); assert.equal(view.query, query);
  await f.ui({ type: 'confirm', token: view.token }); assert.equal(await p, true);
  assert.deepEqual(f.navigations, ['https://www.google.com/search?q=Dragons+%26+%22a%2F%23%22']);
  assert.equal(await f.remote({ type: 'read', selectionId }), null); assert.equal(await f.remote({ type: 'select' }), null);
});

for (const [name, change] of Object.entries({
  'tab switch and return': f => { f.api.tabs.onActivated.fire({ tabId: 8 }); f.api.tabs.onActivated.fire({ tabId: 7 }); },
  'Chrome window switch and return': f => { f.api.windows.onFocusChanged.fire(4); f.api.windows.onFocusChanged.fire(2); },
  'history away and back': f => f.navigateHistory(), 'same URL replacement': f => { f.doc = 'document-2'; },
  'pending navigation': f => { f.tab.pendingUrl = f.tab.url; }, 'same-document URL change': f => { f.tab.url += '#changed'; },
  'tab discarded': f => { f.tab.discarded = true; }, 'private window': f => { f.win.incognito = true; },
  'challenge widget added': f => { f.document.body.insertAdjacentHTML('beforeend', '<div class="g-recaptcha"></div>'); },
  'challenge reached': f => { f.document.title = 'Checking your browser'; }, 'link closed': f => f.links.at(-1).close(),
})) test(`selected read denies ${name}, without changing target`, async t => {
  const f = fixture(t); await f.start(); const { selectionId } = await f.select(); change(f);
  assert.equal(await f.remote({ type: 'read', selectionId }), null);
  assert.equal(await f.remote({ type: 'select' }), null); assert.deepEqual(f.navigations, []);
});

test('document or tab change during preview cannot authorize the old preview token', async t => {
  const f = fixture(t); await f.start(); const { token } = f.state();
  f.api.tabs.onUpdated.fire(7, { status: 'loading' }); await f.ui({ type: 'preview' });
  await f.ui({ type: 'share', token }); assert.equal(await f.remote({ type: 'select' }), null);
  f.doc = 'replacement'; await f.ui({ type: 'share', token: f.state().token }); assert.equal(await f.remote({ type: 'select' }), null);
});

test('read drops collected text on in-flight revocation; surface ignores caller-supplied command extensions', async t => {
  const f = fixture(t); await f.start(); let { selectionId } = await f.select();
  f.after = ([mode]) => { if (mode === 'read') f.api.tabs.onRemoved.fire(7); };
  assert.equal(await f.remote({ type: 'read', selectionId }), null);
  for (const cmd of [ { type: 'read', selector: '*' }, { type: 'click' }, { type: 'google', query: 'x', url: 'https://example.net' }, { type: 'select', tabId: 7 } ]) {
    ({ selectionId } = await f.select()); assert.equal(await f.remote({ ...cmd, selectionId }), null);
  }
  assert.deepEqual(f.navigations, []);
});

test('read caps output and excludes sensitive values and nested hidden or editable elements', async t => {
  const f = fixture(t); await f.start();
  f.document.body.insertAdjacentHTML('afterbegin', '<div style="opacity:0"><b>invisible</b></div><section contenteditable>editable</section><p>token: value</p>');
  for (let i = 0; i < 3; ++i) f.document.body.appendChild(f.document.createElement('p')).textContent = 'x'.repeat(8000);
  const { selectionId } = await f.select(); const text = await f.remote({ type: 'read', selectionId });
  assert.equal(text.length, 16384); assert.match(text, /^Public text [x ]+$/);
});

test('a multi-node credential marker withholds the read rather than disclosing the adjacent text', async t => {
  const f = fixture(t); await f.start(); const { selectionId } = await f.select();
  f.document.body.insertAdjacentHTML('beforeend', '<p>Password:</p><span>adjacent test value</span>');
  assert.equal(await f.remote({ type: 'read', selectionId }), null);
});

test('no privileged or local tabs, ambiguous URLs, interstitials or non-Google actions', async t => {
  const f = fixture(t); await f.start(); await f.ui({ type: 'cancel' });
  const n = f.calls.length;
  for (const href of ['chrome://settings/', 'http://www.google.com/', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://x.home.arpa/', 'https://x@www.google.com/', 'https://www.google.com:444/', 'https://chromewebstore.google.com/']) {
    f.tab.url = href; await f.ui({ type: 'preview' }); assert.equal(f.state().phase, 'ready');
  }
  assert.equal(f.calls.length, n);
  for (const href of ['https://www.google.com/sorry/index', 'https://www.google.com/captcha/']) {
    const denied = fixture(t, href); await denied.start(); assert.equal(denied.state().phase, 'ready');
  }
  for (const href of ['https://www.google.com/preferences', 'https://google.com/', 'https://www.google.com.attacker.net/search']) {
    const other = fixture(t, href); await other.start(); const { selectionId } = await other.select();
    assert.equal(await other.remote({ type: 'google', selectionId, query: 'safe text' }), null); assert.deepEqual(other.navigations, []);
  }
});

test('invalid query or stale selection never reaches review', async t => {
  const f = fixture(t); await f.start();
  for (const query of ['', '  ', 'x'.repeat(257), 'look\u202ehere', 'x\ny', '\u0000', 'one\ud800', 3]) {
    const { selectionId } = await f.select(); assert.equal(await f.remote({ type: 'google', selectionId, query }), null);
  }
  const s = await f.select(); assert.equal(await f.remote({ type: 'read', selectionId: s.selectionId + 'x' }), null);
  assert.equal(await f.remote({ type: 'read', selectionId: s.selectionId }), null); assert.deepEqual(f.navigations, []);
});

for (const reason of ['decline', 'close popup', 'disconnect', 'switch tab', 'challenge at dispatch', 'text-only checkpoint', 'expired']) test(`search confirmation denies ${reason}`, async t => {
  const f = fixture(t); await f.start(); const { selectionId } = await f.select();
  const p = f.remote({ type: 'google', selectionId, query: 'bounded' }); await flush();
  const { token } = f.state(); await f.ui({ type: 'confirm', token: token + 'stale' }); assert.equal(f.state().phase, 'review');
  if (reason === 'decline') await f.ui({ type: 'cancel' });
  if (reason === 'close popup') f.port.disconnect();
  if (reason === 'disconnect') f.links.at(-1).close();
  if (reason === 'switch tab') f.api.tabs.onActivated.fire({ tabId: 8 });
  if (reason === 'expired') { const late = Date.now() + 120001; t.mock.method(Date, 'now', () => late); }
  if (reason === 'challenge at dispatch') f.before = ([mode]) => { if (mode === 'google') f.document.body.innerHTML = '<form id="captcha-form"></form>'; };
  if (reason === 'text-only checkpoint') f.document.body.innerHTML = '<p>Our systems have detected unusual traffic</p>';
  await f.ui({ type: 'confirm', token }); assert.equal(await p, null); assert.deepEqual(f.navigations, []);
});

test('worker accepts only its internal toolbar port; old link cannot consume a new share', async t => {
  const f = fixture(t);
  for (const sender of [{ id: f.api.runtime.id, url: 'https://example.net' }, { id: 'other', url: f.api.runtime.getURL('popup.html') },
    { id: f.api.runtime.id, url: f.api.runtime.getURL('popup.html'), tab: { id: 7 } }]) {
    f.open({ sender }); await f.ui({ type: 'pair', ticket: 'opaque-card' }); assert.equal(f.links.length, 0);
  }
  await f.start(); const old = f.links[0]; old.close(); await f.ui({ type: 'pair', ticket: 'opaque-card' });
  const { selectionId } = await f.select(); assert.equal(await old.handle({ type: 'read', selectionId }), null);
  assert.equal(await f.remote({ type: 'read', selectionId }), 'Public text');
});

test('popup requires trusted active clicks, clears pairing card, renders the exact query as text', async t => {
  const dom = new JSDOM(await readFile(new URL('popup.html', ext), 'utf8')); t.after(() => dom.window.close());
  const doc = dom.window.document, el = id => doc.getElementById(id), sent = [], clicks = {}, activation = { isActive: false };
  const port = { onMessage: signal(), onDisconnect: signal(), postMessage: m => sent.push(m) };
  for (const button of doc.querySelectorAll('button')) button.addEventListener = (_, fn) => { clicks[button.id] = fn; };
  setupPopup({ runtime: { connect: () => port } }, doc, activation);
  port.onMessage.fire({ phase: 'offline' }); el('card').value = 'opaque-card'; clicks.pair({ isTrusted: true }); activation.isActive = true;
  clicks.pair({ isTrusted: false }); assert.equal(sent.length, 0); clicks.pair({ isTrusted: true });
  assert.deepEqual(sent.pop(), { type: 'pair', ticket: 'opaque-card' }); assert.equal(el('card').value, '');
  port.onMessage.fire({ phase: 'preview', origin: 'https://www.google.com', tabId: 7, token: 'preview' });
  assert.equal(el('origin').textContent, 'https://www.google.com'); clicks.share({ isTrusted: false }); assert.equal(sent.length, 0);
  clicks.share({ isTrusted: true }); assert.deepEqual(sent.pop(), { type: 'share', token: 'preview' });
  const query = '<img onerror=x> & 🐉'; port.onMessage.fire({ phase: 'review', origin: 'https://www.google.com', tabId: 7, query, token: 'review' });
  assert.equal(el('query').children.length, 0); assert.equal(el('query').textContent, query);
  clicks.confirm({ isTrusted: false }); assert.equal(sent.length, 0); clicks.confirm({ isTrusted: true });
  assert.deepEqual(sent.pop(), { type: 'confirm', token: 'review' }); port.onDisconnect.fire(); assert.equal(el('query').textContent, '');
});
