import { originOf } from "./extension-core.mjs";
import { documentMark, readMarkedDocument } from "./review-page.mjs";

const ttl = 60_000;
const deny = () => { throw new Error("Read review unavailable."); };
const record = (m, keys) => m && typeof m === "object" && !Array.isArray(m) && Object.keys(m).length === keys.length && keys.every((k) => Object.hasOwn(m, k));
const eligible = (t) => t?.active === true && t.incognito === false && t.status === "complete" && !t.pendingUrl && !t.discarded &&
  Number.isSafeInteger(t.id) && t.id >= 0 && Number.isSafeInteger(t.windowId) && t.windowId >= 0;

// trustedPort is a capability supplied ONLY by the component harness. Neither an extension
// message, a port name nor an "approved" payload can authenticate a Desktop/native peer.
export function startReview({ browser, allowedOrigins, trustedPort }) {
  const rt = browser?.runtime;
  const tabs = browser?.tabs;
  const windows = browser?.windows;
  const cleanup = [];
  let ticket, popup, leavePopup, disposed = false;

  function listen(list, event, fn) {
    if (typeof event?.addListener !== "function" || typeof event.removeListener !== "function") deny();
    event.addListener(fn); list.push(() => event.removeListener(fn));
  }
  function notify(phase, s) {
    popup?.postMessage(s ? { phase, origin: s.origin, tabId: s.tabId, windowId: s.windowId } : { phase });
  }
  function clear(s, phase = "closed") {
    if (!s || ticket !== s) return;
    ticket = undefined; clearTimeout(s.timer);
    if (s.shared && phase !== "done") {
      try { trustedPort.postMessage({ type: "revoked", selectionId: s.id }); } catch { /* EOF */ }
    }
    try { notify(phase); } catch { /* popup lost */ }
  }
  function live(s) {
    if (!s || ticket !== s || disposed || Date.now() >= s.deadline) deny();
  }
  async function current(s) {
    live(s);
    const [tab, active, win] = await Promise.all([tabs.get(s.tabId), tabs.query({ active: true, windowId: s.windowId }), windows.get(s.windowId)]);
    live(s);
    const same = (t) => eligible(t) && t.id === s.tabId && t.windowId === s.windowId && t.url === s.url;
    if (!same(tab) || !Array.isArray(active) || active.length !== 1 || !same(active[0]) || win?.id !== s.windowId || win.focused !== true) deny();
  }
  async function inject(s, func, args) {
    live(s);
    // Use the browser's document-scoped routing too when the initial top-frame probe
    // returned a document ID. Always require the isolated Document mark inside the read.
    const target = s.documentId ? { tabId: s.tabId, documentIds: [s.documentId] } : { tabId: s.tabId, frameIds: [0] };
    const frames = await browser.scripting.executeScript({ target, world: "ISOLATED", func, args });
    live(s);
    if (!Array.isArray(frames) || frames.length !== 1 || frames[0]?.frameId !== 0 || frames[0].error) deny();
    const doc = frames[0].documentId;
    if (s.documentId && s.documentId !== doc) deny();
    if (doc !== undefined) {
      if (typeof doc !== "string" || !doc.length || doc.length > 128) deny();
      s.documentId = doc;
    }
    return frames[0].result;
  }
  async function verify(s, create = false) {
    await current(s);
    if (await inject(s, documentMark, [s.url, s.key, create]) !== true) deny();
    await current(s);
  }
  async function preview(s) {
    const active = await tabs.query({ active: true, currentWindow: true });
    live(s);
    const tab = active?.[0];
    if (active.length !== 1 || !eligible(tab) || !allowedOrigins.includes(originOf(tab.url))) deny();
    Object.assign(s, { tabId: tab.id, windowId: tab.windowId, origin: originOf(tab.url), url: tab.url });
    await verify(s, true); live(s);
    s.phase = "preview"; notify("preview", s);
  }
  async function fromPopup(s, port, msg) {
    live(s);
    if (popup !== port || !record(msg, ["type"])) deny();
    if (msg.type === "cancel") return clear(s);
    if (msg.type === "select" && s.phase === "preview" && port === s.owner) {
      s.phase = "checking";
      await verify(s); live(s);
      s.phase = "parked"; s.shared = true;
      trustedPort.postMessage({ type: "selection", selectionId: s.id, origin: s.origin, tabId: s.tabId });
      notify("parked", s);
    } else if (msg.type === "apply" && s.phase === "review" && port !== s.owner) {
      s.phase = "reading"; notify("reading", s);
      await verify(s);
      const text = await inject(s, readMarkedDocument, [s.url, s.origin, s.key, s.deadline]);
      if (typeof text !== "string" || text.length > 16384) deny();
      await verify(s); live(s);
      trustedPort.postMessage({ type: "read-result", selectionId: s.id, text });
      clear(s, "done");
    } else deny();
  }
  function connect(port) {
    if (disposed || !trustedPort || popup || port?.name !== "dragons-read-popup" || !rt.id ||
        port.sender?.id !== rt.id || port.sender?.url !== rt.getURL("review-popup.html") || port.sender.tab != null) {
      port.disconnect(); return;
    }
    popup = port;
    const handlers = [];
    function leave() {
      for (const off of handlers.splice(0)) off();
      if (popup !== port) return;
      popup = leavePopup = undefined;
      if (ticket && !["parked", "requested"].includes(ticket.phase)) clear(ticket);
    }
    try {
      leavePopup = leave;
      listen(handlers, port.onDisconnect, leave);
      if (!ticket) {
        const s = ticket = { owner: port, id: crypto.randomUUID(), key: crypto.randomUUID(), deadline: Date.now() + ttl, phase: "checking" };
        s.timer = setTimeout(() => clear(s), ttl);
        void preview(s).catch(() => clear(s));
      } else if (ticket.phase === "requested" && ticket.owner !== port) {
        const s = ticket; s.phase = "checking";
        void verify(s).then(() => { live(s); s.phase = "review"; notify("review", s); }).catch(() => clear(s));
      } else { live(ticket); notify("parked", ticket); }
      const s = ticket;
      listen(handlers, port.onMessage, (msg) => { void fromPopup(s, port, msg).catch(() => clear(s)); });
    } catch { clear(ticket); leave(); port.disconnect(); }
  }
  function fromHost(msg) {
    const s = ticket;
    try {
      live(s);
      if (!record(msg, ["type", "selectionId"]) || msg.selectionId !== s.id || msg.type !== "approved-read" || s.phase !== "parked") deny();
      s.phase = "requested"; // Only a newly opened extension popup can advance this state.
    } catch { clear(s); }
  }
  function dispose() {
    if (disposed) return;
    disposed = true; clear(ticket);
    const port = popup; leavePopup?.(); port?.disconnect();
    for (const off of cleanup.splice(0)) off();
  }
  try {
    if (!trustedPort || typeof trustedPort.postMessage !== "function" || typeof rt?.getURL !== "function" || !rt.id ||
        typeof tabs?.query !== "function" || typeof tabs.get !== "function" || typeof windows?.get !== "function" ||
        typeof browser.scripting?.executeScript !== "function" || typeof globalThis.crypto?.randomUUID !== "function" ||
        !Array.isArray(allowedOrigins) || !allowedOrigins.length || allowedOrigins.length > 16 ||
        new Set(allowedOrigins).size !== allowedOrigins.length || allowedOrigins.some((o) => typeof o !== "string" || originOf(o) !== o)) deny();
    const affected = (id) => ticket && (ticket.tabId === undefined || ticket.tabId === id);
    listen(cleanup, tabs.onUpdated, (id, c) => { if (affected(id) && (c?.url !== undefined || c?.status === "loading" || c?.discarded)) clear(ticket); });
    for (const e of [tabs.onDetached, tabs.onRemoved]) listen(cleanup, e, (id) => { if (affected(id)) clear(ticket); });
    if (tabs.onReplaced) listen(cleanup, tabs.onReplaced, (a, b) => { if (affected(a) || affected(b)) clear(ticket); });
    listen(cleanup, tabs.onActivated, (a) => { if (ticket && (a.tabId !== ticket.tabId || a.windowId !== ticket.windowId)) clear(ticket); });
    listen(cleanup, windows.onFocusChanged, (id) => {
      if (!ticket || id === ticket.windowId) return;
      if (id === -1 && ["parked", "requested"].includes(ticket.phase)) return; // Desktop approval, never page access.
      clear(ticket);
    });
    listen(cleanup, trustedPort.onMessage, fromHost);
    listen(cleanup, trustedPort.onDisconnect, dispose);
    listen(cleanup, rt.onConnect, connect);
  } catch { dispose(); throw new Error("Read review disabled."); }
  return dispose;
}
