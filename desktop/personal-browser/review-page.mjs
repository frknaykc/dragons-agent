// Fixed isolated-world functions. The marker belongs to this Document, not its URL or tab;
// page scripts cannot see it. Mark/check do not traverse the DOM or return page data.
export function documentMark(url, key, create) {
  if (window.top !== window || document.visibilityState !== "visible" || location.href !== url) return false;
  if (create) {
    if (!globalThis.__dragonsReadReviewWatcher) {
      window.addEventListener("pagehide", () => { delete globalThis.__dragonsReadReview; }, true);
      globalThis.__dragonsReadReviewWatcher = true;
    }
    globalThis.__dragonsReadReview = { document, key, used: false };
  }
  const mark = globalThis.__dragonsReadReview;
  return mark?.document === document && mark.key === key;
}

// Serialized by scripting.executeScript, so all guards must live inside this function.
export function readMarkedDocument(url, origin, key, deadline) {
  const mark = globalThis.__dragonsReadReview;
  if (!mark || mark.used || mark.document !== document || mark.key !== key) return null;
  mark.used = true; // one shot; keep identity for the post-read check
  if (window.top !== window || document.visibilityState !== "visible" || location.href !== url ||
      location.origin !== origin || Date.now() >= deadline || !document.body) return null;
  const sensitive = /pass(?:word|code)?|secret|token|auth|otp|one.?time|2fa|mfa|verif|security.?code|cvv|cvc|csc|card|credit|debit|payment|expir|iban|routing|account|pin\b|login|username|private/i;
  const excluded = "script, style, noscript, template, iframe, object, form, input, textarea, select, [contenteditable], [data-private], [inert]";
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let text = "";
  for (let i = 0; i < 4096 && text.length < 16384; i++) {
    const node = walker.nextNode();
    if (!node) break;
    let el = node.parentElement;
    if (!el || el.closest(excluded)) continue;
    let visible = true;
    for (let depth = 0; el; el = el.parentElement) {
      const style = window.getComputedStyle(el);
      if (++depth > 64 || el.hidden || el.isContentEditable || el.getAttribute("aria-hidden") === "true" ||
          style.display === "none" || style.visibility !== "visible" || style.opacity === "0" ||
          ["type", "name", "id", "autocomplete", "aria-label", "placeholder", "data-testid"].some((attr) => sensitive.test(el.getAttribute(attr) ?? ""))) {
        visible = false; break;
      }
    }
    if (!visible) continue;
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) continue; // e.g. text in a collapsed <details>
    const value = node.substringData(0, 16384).replace(/\s+/g, " ").trim();
    if (value) text = (text + (text ? " " : "") + value).slice(0, 16384);
  }
  return Date.now() < deadline ? text : null;
}
