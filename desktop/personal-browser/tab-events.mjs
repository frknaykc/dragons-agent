// Watch from BEFORE the first asynchronous tab lookup. An unresolved ID makes the
// affected event ambiguous, so invalidate rather than assuming it was another tab.
export function watchTabScope(browser, scope, revoke) {
  const forTab = (s, id) => s.tabId === undefined || s.tabId === id;
  const events = [
    [browser.tabs.onActivated, (s, info) => s.tabId !== info.tabId || s.windowId !== info.windowId],
    [browser.tabs.onUpdated, (s, id, change) => forTab(s, id) && (change?.url !== undefined || change?.status === "loading" || change?.discarded === true)],
    [browser.tabs.onRemoved, forTab],
    [browser.windows.onFocusChanged, (s, id) => s.windowId !== id],
  ];
  if (browser.tabs.onDetached) events.push([browser.tabs.onDetached, forTab]);
  if (browser.tabs.onReplaced) events.push([browser.tabs.onReplaced, (s, added, removed) => forTab(s, removed) || forTab(s, added)]);
  if (events.some(([event]) => !event?.addListener || !event.removeListener)) throw new Error("Tab cancellation unavailable.");
  const cleanups = [];
  const stop = () => { for (const remove of cleanups.splice(0)) remove(); };
  try {
    for (const [event, affected] of events) {
      const listener = (...args) => { const s = scope(); if (s && affected(s, ...args)) revoke(); };
      event.addListener(listener);
      cleanups.push(() => event.removeListener(listener));
    }
  } catch (error) { stop(); throw error; }
  return stop;
}
