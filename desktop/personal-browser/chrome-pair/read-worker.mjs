import { performPageOperation } from './page-operations.mjs';
import { currentTab, enabledSites, linkKey, sameTab, sitePrefix, validInstallation } from './site-policy.mjs';

const host = 'org.dragonsagent.desktop_pair';
const wakeAlarm = 'check-enabled-selected-tab';
const deny = () => { throw new Error('Unavailable'); };
const exact = (m, keys) => m && typeof m === 'object' && !Array.isArray(m) &&
  Object.keys(m).length === keys.length && keys.every(k => Object.hasOwn(m, k));

// Serialized by Chrome into the isolated world. Only a boolean leaves it. The
// mark also catches away-and-back history changes before tab events arrive.
function checkDocument(href, nonce, create, deadline) {
  if (window !== window.top || location.href !== href || Date.now() >= deadline ||
      document.visibilityState !== 'visible' || !window.navigation) return false;
  if (create) {
    const old = globalThis.__dragonsSelected;
    old?.controller.abort();
    const controller = new AbortController();
    const clear = () => { controller.abort(); delete globalThis.__dragonsSelected; };
    for (const name of ['navigate', 'currententrychange']) window.navigation.addEventListener(name, clear, { signal: controller.signal });
    window.addEventListener('pagehide', clear, { signal: controller.signal });
    globalThis.__dragonsSelected = { controller, nonce, document };
  }
  const mark = globalThis.__dragonsSelected;
  return mark?.document === document && mark.nonce === nonce;
}

export function startReadWorker(browser) {
  let port, ticket, busy, stopped = false;
  let epoch = 0, checking = false, recheck = false, retry = 0, reconnect, expiry, watchdog;
  const listeners = [];
  function on(event, fn) { event.addListener(fn); listeners.push(() => event.removeListener(fn)); }
  function revoke() { ++epoch; ticket = undefined; clearTimeout(expiry); }
  function drop(p) {
    if (port !== p) return;
    port = busy = undefined; clearTimeout(watchdog); revoke();
    try { p.disconnect(); } catch { /* already gone */ }
  }
  function retryLater() {
    if (stopped || reconnect || retry >= 3) return;
    reconnect = setTimeout(() => { reconnect = undefined; void reconcile(); }, [1000, 4000, 12000][retry++]);
  }
  async function reconcile() {
    if (stopped) return;
    if (checking) { recheck = true; return; }
    checking = true;
    try {
      const [sites, values] = await Promise.all([enabledSites(browser), browser.storage.local.get(linkKey)]);
      const installation = values[linkKey];
      if (stopped || recheck) return;
      if (!sites.length || !validInstallation(installation)) {
        if (port) drop(port);
        await browser.alarms.clear(wakeAlarm);
        return;
      }
      // Timers disappear when an MV3 worker sleeps. A single one-minute alarm
      // covers Desktop starting later without a routine toolbar gesture.
      if (!await browser.alarms.get(wakeAlarm)) await browser.alarms.create(wakeAlarm, { periodInMinutes: 1 });
      if (port) return;
      const tab = await currentTab(browser);
      if (stopped || recheck || !sites.includes(tab?.origin)) return;
      const p = port = browser.runtime.connectNative(host);
      p.onDisconnect.addListener(() => {
        void browser.runtime.lastError;
        if (port === p) { drop(p); retryLater(); }
      });
      p.onMessage.addListener(m => { void receive(p, m); });
      p.postMessage({ type: 'chrome-read-v2', installation });
    } catch { if (port) drop(port); retryLater(); }
    finally { checking = false; if (recheck) { recheck = false; void reconcile(); } }
  }
  function wake() {
    if (port || reconnect) return;
    retry = 0; void reconcile();
  }
  function live(s) {
    if (ticket !== s || !s || s.epoch !== epoch || port !== s.port || Date.now() >= s.deadline) deny();
  }
  async function current(s) {
    live(s);
    const [tab, sites] = await Promise.all([currentTab(browser), enabledSites(browser)]);
    live(s);
    if (!tab || !sites.includes(tab.origin) || (s.tab && !sameTab(s.tab, tab))) deny();
    s.tab = tab;
  }
  async function inject(s, func, args) {
    live(s);
    const target = s.doc ? { tabId: s.tab.tabId, documentIds: [s.doc] } : { tabId: s.tab.tabId, frameIds: [0] };
    const frames = await browser.scripting.executeScript({ target, world: 'ISOLATED', func, args });
    live(s);
    if (frames?.length !== 1 || frames[0]?.frameId !== 0 || frames[0].error ||
        typeof frames[0].documentId !== 'string' || !frames[0].documentId.length || frames[0].documentId.length > 128 ||
        (s.doc && frames[0].documentId !== s.doc)) deny();
    s.doc = frames[0].documentId;
    return frames[0].result;
  }
  async function verify(s, create = false) {
    await current(s);
    if (await inject(s, checkDocument, [s.tab.href, s.nonce, create, s.deadline]) !== true) deny();
    await current(s);
  }
  async function receive(p, m) {
    if (p !== port) return;
    // No request IDs in the protocol: never reorder responses or queue page reads.
    if (busy) { drop(p); retryLater(); return; }
    busy = p;
    watchdog = setTimeout(() => { if (port === p) { drop(p); retryLater(); } }, 10000);
    try {
      if (exact(m, ['type']) && m.type === 'select') {
        revoke();
        const s = ticket = { epoch, port: p, nonce: crypto.randomUUID(), id: crypto.randomUUID(), deadline: Date.now() + 60000 };
        expiry = setTimeout(() => { if (ticket === s) revoke(); }, 60000);
        await verify(s, true); live(s);
        p.postMessage({ type: 'selection', origin: s.tab.origin, selectionId: s.id });
      } else {
        const s = ticket;
        live(s);
        if (!exact(m, ['type', 'selectionId']) || m.type !== 'read' || m.selectionId !== s.id) deny();
        await verify(s); live(s);
        const r = await inject(s, performPageOperation, [{ operation: 'read' }, s.tab.origin, s.tab.href, s.deadline, s.nonce]);
        if (r?.ok !== true || r.url !== s.tab.origin || typeof r.text !== 'string' || r.text.length > 16384) deny();
        await verify(s); live(s);
        revoke(); p.postMessage({ type: 'result', text: r.text });
      }
    } catch {
      if (port === p) {
        revoke();
        try { p.postMessage({ type: 'unavailable' }); } catch { drop(p); retryLater(); }
      }
    } finally { if (busy === p) { clearTimeout(watchdog); busy = undefined; } }
  }

  const affected = id => ticket && (!ticket.tab || ticket.tab.tabId === id);
  on(browser.tabs.onUpdated, (id, c) => { if (affected(id) && (c.url !== undefined || c.status === 'loading' || c.discarded)) revoke(); });
  for (const event of [browser.tabs.onRemoved, browser.tabs.onDetached]) on(event, id => { if (affected(id)) revoke(); });
  on(browser.tabs.onReplaced, (a, b) => { if (affected(a) || affected(b)) revoke(); });
  on(browser.tabs.onActivated, () => { revoke(); wake(); });
  on(browser.windows.onFocusChanged, id => {
    if (id !== -1 && ticket?.tab?.windowId !== id) revoke(); // -1: Desktop has focus, Chrome selection is unchanged.
    wake();
  });
  on(browser.permissions.onRemoved, removed => {
    revoke();
    const keys = (removed.origins ?? []).filter(p => p.endsWith('/*')).map(p => sitePrefix + p.slice(0, -2));
    if (keys.length) void browser.storage.local.remove(keys).catch(() => {});
    void reconcile();
  });
  on(browser.storage.onChanged, (changes, area) => {
    if (area === 'local' && Object.hasOwn(changes, linkKey)) {
      if (port) drop(port); retry = 0; void reconcile(); return;
    }
    if (area === 'local' && Object.keys(changes).some(k => k.startsWith(sitePrefix))) { revoke(); retry = 0; void reconcile(); }
  });
  on(browser.runtime.onStartup, wake);
  on(browser.alarms.onAlarm, alarm => { if (!port && !reconnect && alarm.name === wakeAlarm) void reconcile(); });
  void reconcile();
  return () => { stopped = true; clearTimeout(reconnect); if (port) drop(port); for (const off of listeners) off(); };
}

if (globalThis.chrome) startReadWorker(chrome);
