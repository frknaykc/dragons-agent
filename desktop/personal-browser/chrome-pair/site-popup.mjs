import { currentTab, enabledSites, linkKey, pattern, sameTab, sitePrefix } from './site-policy.mjs';

// A manual link is a distinct protocol from auto-connect. Generate a fresh,
// profile-local (not sync) identifier even when relinking after a copied profile.
export function setupLinkButton(browser, button, status, activation) {
  button.addEventListener('click', async e => {
    if (!e.isTrusted || !activation.isActive || button.disabled) return;
    button.disabled = true;
    let port, timer;
    try {
      const installation = crypto.randomUUID();
      port = browser.runtime.connectNative('org.dragonsagent.desktop_pair');
      await new Promise((resolve, reject) => {
        timer = setTimeout(reject, 7000);
        port.onMessage.addListener(m => m?.type === 'linked' && Object.keys(m).length === 1 ? resolve() : reject());
        port.onDisconnect.addListener(() => { void browser.runtime.lastError; reject(); });
        port.postMessage({ type: 'chrome-link-v1', installation });
      });
      await browser.storage.local.set({ [linkKey]: installation });
      status.textContent = 'This profile is linked. Only sites you enable are eligible.';
    } catch { status.textContent = 'Link not confirmed. Open a local Desktop workspace and try again.'; }
    finally { clearTimeout(timer); port?.disconnect(); button.disabled = false; }
  });
}

export async function setupSiteButton(browser, button, status, activation) {
  let stale = false, tab;
  const invalidate = () => { stale = true; button.disabled = true; status.textContent = 'Selection changed. Reopen this popup.'; };
  browser.tabs.onActivated.addListener(invalidate);
  browser.tabs.onUpdated.addListener((id, c) => { if ((!tab || id === tab.tabId) && (c.url !== undefined || c.status === 'loading')) invalidate(); });
  browser.windows.onFocusChanged.addListener(id => { if (id !== -1 && id !== tab?.windowId) invalidate(); });
  try {
    tab = await currentTab(browser);
    if (!tab) throw new Error();
    const sites = await enabledSites(browser), enabled = sites.includes(tab.origin);
    if (stale || (!enabled && sites.length >= 16)) throw new Error();
    button.textContent = `${enabled ? 'Disable' : 'Enable'} reads for ${tab.origin}`;
    button.disabled = false;
    button.addEventListener('click', async event => {
      if (button.disabled || stale || !event.isTrusted || !activation.isActive) return;
      button.disabled = true;
      const spec = { origins: [pattern(tab.origin)] }, key = sitePrefix + tab.origin;
      try {
        if (enabled) {
          await browser.storage.local.remove(key);
          await browser.permissions.remove(spec);
          status.textContent = 'Site reads disabled.';
        } else {
          // Request exactly the displayed site synchronously in the trusted gesture.
          if (!await browser.permissions.request(spec)) throw new Error();
          const current = await currentTab(browser);
          if (stale || !sameTab(tab, current)) { await browser.permissions.remove(spec); throw new Error(); }
          await browser.storage.local.set({ [key]: true });
          status.textContent = 'Site enabled. Approve individual reads in Desktop chat.';
        }
      } catch { status.textContent = 'Site access was not changed or could not be confirmed. Reopen to check.'; }
    });
  } catch { button.disabled = true; button.textContent = 'Site unavailable'; }
}

if (globalThis.document) {
  setupLinkButton(chrome, document.querySelector('#link'), document.querySelector('#link-status'), navigator.userActivation);
  void setupSiteButton(chrome, document.querySelector('#site'), document.querySelector('#site-status'), navigator.userActivation);
}
