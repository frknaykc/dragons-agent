// Browser-independent WebExtension controller. The caller must be an installed, user-enabled
// extension; this module neither attaches to a profile nor starts a browser on its own.
// The caller must enforce the actual browser action gesture, trusted host policy, page-level
// sensitive field checks, redirect/request blocking and per-call runtime approval separately.
const BUNDLES = Object.freeze({
  chrome: "com.google.Chrome",
  firefox: "org.mozilla.firefox",
  safari: "com.apple.Safari",
});

function unavailable(tab) {
  return !tab || tab.incognito || tab.pendingUrl || tab.discarded || tab.status === "loading";
}

export function originOf(raw) {
  if (typeof raw !== "string" || raw.length > 2048 || /[\\\x00-\x20\x7f]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.port || /^\d+(?:\.\d+){3}$/.test(url.hostname) ||
        !/^[a-z0-9.-]+$/.test(url.hostname) || !url.hostname.includes(".") ||
        url.hostname.includes("..") || url.hostname.split(".").some((label) => !label || label.startsWith("-") || label.endsWith("-")) ||
        /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion)$/.test(url.hostname)) return null;
    return url.origin;
  } catch { return null; }
}

export function resolveBrowser(choice, defaultBundleId, installedBundles) {
  if (!Array.isArray(installedBundles)) throw new Error("Browser inventory unavailable.");
  if (choice !== "default" && !Object.hasOwn(BUNDLES, choice)) throw new Error("Unsupported browser choice.");
  const bundleId = choice === "default" ? defaultBundleId : BUNDLES[choice];
  if (!Object.values(BUNDLES).includes(bundleId)) throw new Error("Default browser unsupported; no silent fallback.");
  if (!installedBundles.includes(bundleId)) throw new Error("Selected browser is not installed.");
  return { bundleId, browser: Object.keys(BUNDLES).find((key) => BUNDLES[key] === bundleId) };
}

/** User gesture selects one tab; a different active tab, redirect or denied origin revokes it. */
export function createTabController({ tabs, windows, allowedOrigins, onSelection }) {
  if (!tabs || typeof tabs.get !== "function" || typeof tabs.query !== "function" ||
      !windows || typeof windows.get !== "function" ||
      typeof onSelection !== "function" || !Array.isArray(allowedOrigins) ||
      allowedOrigins.length === 0 || allowedOrigins.length > 16 ||
      allowedOrigins.some((origin) => typeof origin !== "string" || originOf(origin) !== origin)) {
    throw new Error("Invalid personal browser policy.");
  }
  const origins = new Set(allowedOrigins);
  if (origins.size !== allowedOrigins.length) throw new Error("Duplicate browser origin.");
  let selection;
  let selectedUrl; // Kept inside the extension, never in a status notification.
  let busy = false;
  let generation = 0;
  function revoke() { generation++; selection = undefined; selectedUrl = undefined; onSelection(null); }
  async function attachFromUserGesture(tab) {
    revoke();
    const pendingGeneration = generation;
    const url = tab?.url;
    if (unavailable(tab) || !Number.isSafeInteger(tab.id) || tab.id < 0 || !Number.isSafeInteger(tab.windowId) || tab.windowId < 0 ||
        !origins.has(originOf(tab?.url))) throw new Error("Tab not eligible for activation.");
    const [active, window] = await Promise.all([tabs.query({ active: true, windowId: tab.windowId }), windows.get(tab.windowId)]);
    if (generation !== pendingGeneration || window?.focused !== true || active.length !== 1 || unavailable(active[0]) ||
        active[0].id !== tab.id || active[0].windowId !== tab.windowId || active[0].url !== url || tab.url !== url) throw new Error("Selected tab changed.");
    selectedUrl = url;
    selection = { tabId: tab.id, windowId: tab.windowId, origin: originOf(tab.url) };
    // Show only the bound origin and opaque tab ID; never send tab title or page text as status.
    onSelection({ ...selection });
    return { ...selection };
  }
  async function current() {
    if (!selection) throw new Error("Personal browser is not activated.");
    const bound = selection;
    const [tab, active, window] = await Promise.all([
      tabs.get(bound.tabId),
      tabs.query({ active: true, windowId: bound.windowId }),
      windows.get(bound.windowId),
    ]);
    if (selection !== bound || unavailable(tab) || tab.id !== bound.tabId || tab.windowId !== bound.windowId ||
        window?.focused !== true || active.length !== 1 || unavailable(active[0]) || active[0].id !== bound.tabId || active[0].windowId !== bound.windowId ||
        tab.url !== selectedUrl || active[0].url !== selectedUrl ||
        !origins.has(bound.origin)) {
      revoke();
      throw new Error("Selected tab changed or left its allowed origin.");
    }
    return { ...bound, url: tab.url };
  }
  async function run(command, execute) {
    if (!command || typeof command !== "object" || !["read", "click", "fill", "navigate"].includes(command.operation) ||
        typeof execute !== "function") throw new Error("Invalid personal browser command.");
    if (busy) throw new Error("Personal browser operation in progress.");
    busy = true;
    const admitted = generation;
    try {
      const bound = await current();
      if (generation !== admitted) throw new Error("Selection changed.");
      if (command.operation === "navigate" && originOf(command.url) !== bound.origin) throw new Error("Destination outside selected origin.");
      if (["click", "fill"].includes(command.operation) &&
          (typeof command.selector !== "string" || !command.selector.length || command.selector.length > 256 ||
           /pass(?:word|code)?|secret|token|auth|otp|2fa|mfa|cvv|cvc|card|payment|pin\b/i.test(command.selector))) {
        throw new Error("Sensitive or invalid target.");
      }
      if (command.operation === "fill" && (typeof command.value !== "string" || command.value.length > 2048 ||
          /[\x00-\x1f\x7f]/.test(command.value))) throw new Error("Invalid field value.");
      const result = await execute({ ...bound }, command);
      // Never return page content if a redirect/tab switch happened while the command was running.
      const after = await current();
      if (generation !== admitted) throw new Error("Selection changed.");
      if (after.tabId !== bound.tabId || after.origin !== bound.origin || originOf(result?.url) !== bound.origin ||
          (command.operation !== "navigate" && after.url !== bound.url)) {
        revoke();
        throw new Error("Browser operation escaped selected tab.");
      }
      return result;
    } catch (error) { revoke(); throw error; }
    finally { busy = false; }
  }
  return { attachFromUserGesture, current, run, revoke };
}
