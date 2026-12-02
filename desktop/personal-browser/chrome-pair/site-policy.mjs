// Chrome host match patterns cannot isolate a port. Only canonical public HTTPS
// sites on the default port are eligible. Never store a tab URL, title or page text.
export const linkKey = 'desktop-read-installation';
export const validInstallation = id => typeof id === 'string' && id.length === 36 && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
export const sitePrefix = 'read-site:';
export function siteOf(href) {
  if (typeof href !== 'string' || href.length > 2048 || /[\\\x00-\x20\x7f]/.test(href)) return null;
  try {
    const u = new URL(href), host = u.hostname;
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.href !== href || host.length > 253 ||
        !host.includes('.') || host.split('.').some(s => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) ||
        /^\d+(?:\.\d+){3}$/.test(host) || /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion)$/.test(host) ||
        host === 'home.arpa' || host.endsWith('.home.arpa') || host === 'chromewebstore.google.com' || host === 'chrome.google.com') return null;
    return u.origin;
  } catch { return null; }
}

export async function currentTab(browser) {
  // Unlike currentWindow/focused, this remains the selected window *within the explicitly
  // linked installation* when the user switches to Desktop. Not a global Chrome selection. Never fall back to a different normal window.
  const win = await browser.windows.getLastFocused();
  if (win?.type !== 'normal' || win.incognito !== false || !Number.isSafeInteger(win.id) || win.id < 0) return null;
  const tabs = await browser.tabs.query({ active: true, windowId: win.id });
  const t = tabs[0];
  if (tabs.length !== 1 || t?.windowId !== win.id || t.active !== true || t.incognito !== false ||
      t.status !== 'complete' || t.pendingUrl || t.discarded || !Number.isSafeInteger(t.id) || t.id < 0) return null;
  const origin = siteOf(t.url);
  return origin ? { tabId: t.id, windowId: win.id, href: t.url, origin } : null;
}
export function sameTab(a, b) {
  return !!a && !!b && a.tabId === b.tabId && a.windowId === b.windowId && a.href === b.href;
}
export const pattern = origin => `${origin}/*`;

// activeTab and a user/enterprise all-sites grant are not feature opt-ins.
export async function enabledSites(browser) {
  const [values, grants] = await Promise.all([browser.storage.local.get(null), browser.permissions.getAll()]);
  return Object.keys(values).filter(k => k.startsWith(sitePrefix) && values[k] === true).map(k => k.slice(sitePrefix.length))
    .filter(o => siteOf(`${o}/`) === o && grants.origins.includes(pattern(o)));
}
