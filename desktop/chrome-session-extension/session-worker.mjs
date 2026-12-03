import { selectedDocument } from './selected-document.mjs';

const exact = (m, ...keys) => !!m && typeof m === 'object' && !Array.isArray(m) &&
  Object.keys(m).length === keys.length && keys.every(k => Object.hasOwn(m, k));
const deny = () => { throw new Error('Unavailable'); };
const validQuery = q => typeof q === 'string' && q.length > 0 && q.trim() === q && q.length <= 256 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(q);
const normalId = id => Number.isSafeInteger(id) && id >= 0;
async function activeTarget(api) {
  // Chrome's last-focused window, not the OS foreground app. Desktop approvals may take focus.
  const win = await api.windows.getLastFocused();
  if (!normalId(win?.id) || win.type !== 'normal' || win.incognito !== false) deny();
  const tabs = await api.tabs.query({ active: true, windowId: win.id }), t = tabs[0];
  if (tabs.length !== 1 || !normalId(t?.id) || t.windowId !== win.id || !t.active || t.incognito !== false || t.status !== 'complete' ||
      t.pendingUrl || t.discarded || typeof t.url !== 'string' || t.url.length > 2048) deny();
  const u = new URL(t.url), h = u.hostname;
  if (u.href !== t.url || u.protocol !== 'https:' || u.username || u.password || u.port || !h.includes('.') || h.length > 253 ||
      h.split('.').some(s => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) || /^\d+(?:\.\d+){3}$/.test(h) ||
      /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion|home\.arpa)$/.test(h) ||
      ['chromewebstore.google.com', 'chrome.google.com', 'consent.google.com', 'accounts.google.com'].includes(h)) deny();
  return { tabId: t.id, windowId: win.id, origin: u.origin, href: t.url };
}

// The worker owns both the authenticated connection and the one-use grant. Popup
// destruction never rebinds a grant to a new tab. Worker termination loses everything.
export function startSessionWorker(api, connect) {
  let popup, session, grant, timer;
  let note = '';
  function publish() {
    const phase = grant?.phase ?? session?.phase ?? 'offline';
    const state = { phase, note };
    if (grant?.target) Object.assign(state, { origin: grant.target.origin, tabId: grant.target.tabId });
    if (phase === 'preview' || phase === 'review') state.token = grant.uiToken;
    if (phase === 'review') state.query = grant.query;
    void api.action.setBadgeText({ text: phase === 'review' ? '?' : '' }).catch(() => {});
    try { popup?.postMessage(state); } catch { /* popup closed */ }
  }
  function revoke(reason = '') {
    const old = grant; grant = undefined; clearTimeout(timer); old?.decide?.(false);
    note = reason; publish();
  }
  function stop(s, reason) {
    if (!s || session !== s) return;
    session = undefined; revoke(reason);
    try { s.link?.close(); } catch { /* already closed */ }
  }
  function live(g) {
    if (!g || grant !== g || session !== g.owner || Date.now() >= g.deadline) deny();
  }
  async function current(g) {
    live(g); const tab = await activeTarget(api); live(g);
    if (g.target && (tab.href !== g.target.href || tab.tabId !== g.target.tabId || tab.windowId !== g.target.windowId)) deny();
    g.target = tab;
  }
  async function inject(g, mode) {
    live(g);
    const target = g.doc ? { tabId: g.target.tabId, documentIds: [g.doc] } : { tabId: g.target.tabId, frameIds: [0] };
    const rows = await api.scripting.executeScript({ target, world: 'ISOLATED', func: selectedDocument,
      args: [mode, g.target.href, g.nonce, g.deadline, mode === 'google' ? g.query : null] });
    // Navigation can itself invalidate the selection. Its result attests only to dispatch.
    if (mode !== 'google') live(g);
    if (session !== g.owner || rows?.length !== 1 || rows[0]?.frameId !== 0 || rows[0].error ||
        typeof rows[0].documentId !== 'string' || !rows[0].documentId || rows[0].documentId.length > 128 ||
        (g.doc && rows[0].documentId !== g.doc)) deny();
    g.doc = rows[0].documentId; return rows[0].result;
  }
  async function check(g, mark = false) {
    await current(g); if (await inject(g, mark ? 'mark' : 'check') !== true) deny(); await current(g);
  }
  async function preview(p) {
    if (popup !== p || session?.phase !== 'ready' || grant) return;
    note = '';
    const g = grant = { phase: 'checking', owner: session, nonce: crypto.randomUUID(), uiToken: crypto.randomUUID(), deadline: Date.now() + 120000 };
    timer = setTimeout(() => { if (grant === g) revoke('Selection expired. Choose the tab again.'); }, 120000);
    publish();
    try { await check(g, true); live(g); if (popup !== p) deny(); g.phase = 'preview'; publish(); }
    catch { if (grant === g) revoke('No eligible active document. Open a public HTTPS page, then reopen this popup.'); }
  }
  async function remote(s, m) {
    const g = grant;
    if (session !== s || s.phase !== 'ready' || !g || !['shared', 'claimed'].includes(g.phase)) return null;
    try {
      live(g);
      if (exact(m, 'type') && m.type === 'select' && g.phase === 'shared') {
        g.phase = 'checking-selection'; await check(g); live(g);
        g.phase = 'claimed'; g.selectionId = crypto.randomUUID();
        g.deadline = Math.min(g.deadline, Date.now() + 55_000); // End before Desktop's one-minute selection expires.
        clearTimeout(timer); timer = setTimeout(() => { if (grant === g) revoke('Selection expired. Choose the tab again.'); }, g.deadline - Date.now());
        publish();
        return { origin: g.target.origin, selectionId: g.selectionId };
      }
      if (g.phase !== 'claimed' || m?.selectionId !== g.selectionId) deny();
      g.phase = 'running';
      if (exact(m, 'type', 'selectionId') && m.type === 'read') {
        await check(g); const text = await inject(g, 'read');
        if (typeof text !== 'string' || text.length > 16384) deny();
        await check(g); live(g); revoke('Read complete. Share again for another request.'); return text;
      }
      if (!exact(m, 'type', 'selectionId', 'query') || m.type !== 'google' || !validQuery(m.query) ||
          g.target.origin !== 'https://www.google.com' || !['/', '/search'].includes(new URL(g.target.href).pathname)) deny();
      await check(g); live(g);
      g.phase = 'review'; g.uiToken = crypto.randomUUID(); g.query = m.query;
      const approved = await new Promise(resolve => { g.decide = resolve; publish(); });
      if (!approved) deny();
      await check(g); live(g);
      if (await inject(g, 'google') !== true) deny();
      if (grant === g) revoke('Navigation requested. Share the results tab separately to read it.');
      return true;
    } catch { if (grant === g) revoke('Request not completed. Share again to retry.'); return null; }
  }
  async function onUI(p, m) {
    if (popup !== p) return;
    if (exact(m, 'type', 'ticket') && m.type === 'pair' && !session && typeof m.ticket === 'string' && m.ticket.length && m.ticket.length <= 8192) {
      const s = session = { phase: 'pairing' }; note = ''; publish();
      try {
        const link = await connect(m.ticket, msg => remote(s, msg), () => stop(s, 'Session ended. Get a new pairing card.'));
        if (session !== s) { link.close(); return; }
        s.link = link; s.phase = 'ready'; publish(); if (popup) await preview(popup);
      } catch { stop(s, 'Pairing failed. Get a new pairing card from Desktop.'); }
      return;
    }
    if (exact(m, 'type')) {
      if (m.type === 'disconnect') stop(session, 'Session disconnected.');
      if (m.type === 'cancel' && grant) revoke('Sharing cancelled.');
      if (m.type === 'preview') await preview(p);
      return;
    }
    const g = grant;
    if (!g || !exact(m, 'type', 'token') || m.token !== g.uiToken) return;
    if (m.type === 'confirm' && g.phase === 'review') {
      g.phase = 'running'; g.decide(true); g.decide = undefined; publish(); return;
    }
    if (m.type !== 'share' || g.phase !== 'preview') return;
    g.phase = 'sharing';
    try { await check(g); live(g); if (popup !== p) deny(); g.phase = 'shared'; publish(); }
    catch { if (grant === g) revoke('Tab changed. Choose the tab again.'); }
  }
  api.runtime.onConnect.addListener(p => {
    if (p.name !== 'session-popup' || p.sender?.id !== api.runtime.id || p.sender.url !== api.runtime.getURL('popup.html') || p.sender.tab || popup) {
      p.disconnect(); return;
    }
    popup = p;
    p.onDisconnect.addListener(() => {
      if (popup !== p) return; popup = undefined;
      if (['checking', 'preview', 'sharing', 'review'].includes(grant?.phase)) revoke();
    });
    p.onMessage.addListener(m => { void onUI(p, m).catch(() => {}); });
    publish(); if (!grant) void preview(p);
  });
  const changed = () => { if (grant) revoke('Tab changed. Share the current document again.'); };
  const affects = id => grant && (!grant.target || grant.target.tabId === id);
  api.tabs.onActivated.addListener(changed);
  api.windows.onFocusChanged.addListener(id => { if (id !== -1 && id !== grant?.target?.windowId) changed(); });
  api.tabs.onUpdated.addListener((id, c) => { if (affects(id) && (c.url !== undefined || c.status === 'loading' || c.discarded)) changed(); });
  for (const e of [api.tabs.onDetached, api.tabs.onRemoved]) e.addListener(id => { if (affects(id)) changed(); });
  api.tabs.onReplaced.addListener((a, b) => { if (affects(a) || affects(b)) changed(); });
}
