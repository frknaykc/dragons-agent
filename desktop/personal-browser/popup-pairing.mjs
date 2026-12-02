import { createTabController, originOf } from "./extension-core.mjs";
import { watchTabScope } from "./tab-events.mjs";

// Status-only native port, NOT a host grant. A new toolbar popup and explicit confirmation
// are required after cancellation. Nothing on this port can request a page operation.
export function openPairing({ browser, browserId, allowedOrigins, render }) {
  let phase = "checking";
  let scope = {}; // Unknown until query completes; install cancellation first.
  let previewUrl; // Local equality check only: never send paths, query strings or fragments.
  let controller;
  let unwatch;
  let port;
  let sent = false;
  function onDisconnect() {
    // Chrome exposes a missing/unavailable native host through this transient property.
    void browser.runtime.lastError;
    cancel();
  }
  // disconnect is the ONLY defined host frame. Unknown frames are protocol failures:
  // terminate identically, without reflecting input, performing work or dispatching.
  const onMessage = () => cancel();
  function cancel() {
    if (phase === "closed") return;
    phase = "closed";
    scope = null;
    previewUrl = undefined;
    unwatch?.();
    controller?.revoke();
    if (port) {
      port.onMessage?.removeListener?.(onMessage);
      port.onDisconnect?.removeListener?.(onDisconnect);
      try { if (sent) port.postMessage({ type: "revoked" }); } catch { /* already lost */ }
      try { port.disconnect(); } catch { /* EOF also revokes at host */ }
      port = undefined;
    }
    render(phase, null);
  }
  const eligible = (tab) => tab?.active === true && tab.incognito === false && !tab.pendingUrl &&
    !tab.discarded && tab.status !== "loading" && Number.isSafeInteger(tab.id) && tab.id >= 0 &&
    Number.isSafeInteger(tab.windowId) && tab.windowId >= 0 && allowedOrigins.includes(originOf(tab.url));

  async function preview() {
    try {
      if (!["chrome", "firefox", "safari"].includes(browserId) || typeof browser?.runtime?.connectNative !== "function") return cancel();
      controller = createTabController({ tabs: browser.tabs, windows: browser.windows, allowedOrigins, onSelection() {} });
      unwatch = watchTabScope(browser, () => scope, cancel);
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      if (phase === "closed") return;
      if (tabs.length !== 1 || !eligible(tabs[0])) return cancel();
      const { id: tabId, windowId, url } = tabs[0];
      previewUrl = url;
      scope = { tabId, windowId, origin: originOf(url) };
      phase = "preview";
      render(phase, { ...scope });
    } catch { cancel(); }
  }
  async function confirm() {
    if (phase !== "preview") return;
    phase = "checking";
    render(phase, { ...scope });
    try {
      const tab = await browser.tabs.get(scope.tabId);
      if (phase === "closed") return;
      if (!eligible(tab) || tab.id !== scope.tabId || tab.windowId !== scope.windowId || tab.url !== previewUrl) return cancel();
      await controller.attachFromUserGesture(tab);
      if (phase === "closed") return;
      port = browser.runtime.connectNative("org.dragonsagent.personal_browser");
      port.onDisconnect.addListener(onDisconnect);
      port.onMessage.addListener(onMessage);
      port.postMessage({ type: "selection", browser: browserId, tabId: scope.tabId, origin: scope.origin });
      sent = true;
      phase = "selected";
      render(phase, { ...scope });
    } catch { cancel(); }
  }
  const ready = preview();
  return { ready, confirm, cancel };
}
