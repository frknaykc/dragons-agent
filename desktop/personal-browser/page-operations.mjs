// Kept self-contained so browser.scripting.executeScript can serialize this function into an
// isolated world. The caller must supply the trusted origin and recheck tab/focus/navigation
// around this call. The packaged Chrome reader invokes only read, never click/fill.
export function performPageOperation(command, trustedOrigin, href, deadline, nonce) {
  const sensitive = /pass(?:word|code)?|secret|token|auth|otp|one.?time|2fa|mfa|verif|security.?code|cvv|cvc|csc|card|credit|debit|payment|expir|iban|routing|account|pin\b|login|username|private/i;
  const denied = () => ({ ok: false, url: window.location.origin, error: "Page operation denied." });
  const origin = window.location.origin;
  if (typeof trustedOrigin !== "string" || origin !== trustedOrigin || window.top !== window ||
      document.visibilityState !== "visible" || !command || typeof command !== "object") return denied();

  const hidden = (element) => {
    let depth = 0, branch = null;
    for (let node = element; node && node !== document; branch = node, node = node.parentElement) {
      if (++depth > 64 || (node.tagName === "DETAILS" && !node.open &&
          (!branch || branch.tagName !== "SUMMARY" || node.querySelector(":scope > summary") !== branch))) return true;
      if (node.hidden || node.getAttribute("aria-hidden") === "true" ||
          node.getAttribute("data-private") !== null || node.isContentEditable) return true;
      const style = window.getComputedStyle(node);
      if (style.display === "none" || style.visibility !== "visible" || style.opacity === "0" || style.contentVisibility === "hidden") return true;
    }
    return false;
  };
  const identifiers = (element) => ["type", "name", "id", "autocomplete", "aria-label", "placeholder", "data-testid"].map((key) =>
    element.getAttribute(key) ?? "").join(" ");
  const protectedField = (element) => {
    const tag = element.tagName.toLowerCase();
    if (!["input", "textarea", "select"].includes(tag)) return false;
    const type = (element.getAttribute("type") ?? "text").toLowerCase();
    return tag === "select" || !["text", "search", "button", "submit"].includes(type) ||
      sensitive.test(identifiers(element)) || (element.labels && [...element.labels].some((label) => sensitive.test(label.textContent ?? "")));
  };
  const hasProtectedFields = (element) => [...element.querySelectorAll("input, textarea, select")].some(protectedField);
  const exactTarget = () => {
    if (typeof command.selector !== "string" || command.selector.length === 0 || command.selector.length > 256 ||
        sensitive.test(command.selector)) return null;
    let matches;
    try { matches = document.querySelectorAll(command.selector); } catch { return null; }
    return matches.length === 1 && matches[0].isConnected && matches[0].ownerDocument === document && !hidden(matches[0]) ? matches[0] : null;
  };

  if (command.operation === "read") {
    if (Object.keys(command).some((key) => key !== "operation")) return denied();
    // Check inside the very injection that accesses the DOM, not just in the
    // worker before/after IPC. A same-document navigation can race injection.
    if (href !== undefined && (window.location.href !== href || !Number.isFinite(deadline) || Date.now() >= deadline ||
        typeof nonce !== "string" || globalThis.__dragonsSelected?.nonce !== nonce || globalThis.__dragonsSelected.document !== document)) return denied();
    if (!document.body) return denied();
    const text = [];
    let length = 0;
    let visited = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node && length < 16384 && ++visited <= 4096; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || hidden(parent) || parent.closest("script, style, noscript, template, iframe, object, form, input, textarea, select, [contenteditable], [data-private], [inert]") ||
          sensitive.test(identifiers(parent))) continue;
      range.selectNodeContents(node);
      const { width, height } = range.getBoundingClientRect();
      if (!(width > 0 && height > 0)) continue;
      const value = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!value) continue;
      text.push(value.slice(0, 16384 - length));
      length += value.length + 1;
    }
    // Visible non-form text can STILL be personal; host must obtain approval before disclosure.
    return { ok: true, url: origin, text: text.join(" ").slice(0, 16384) };
  }
  if (command.operation !== "click" && command.operation !== "fill") return denied();
  if (Object.keys(command).some((key) => !["operation", "selector", "value"].includes(key)) ||
      (command.operation === "click" && "value" in command)) return denied();
  const element = exactTarget();
  if (!element) return denied();
  const tag = element.tagName.toLowerCase();
  if (command.operation === "fill") {
    if (typeof command.value !== "string" || command.value.length > 2048 || /[\x00-\x1f\x7f]/.test(command.value) ||
        sensitive.test(command.value) || !["input", "textarea"].includes(tag) || protectedField(element) ||
        (element.getAttribute("autocomplete") && element.getAttribute("autocomplete") !== "off") ||
        element.readOnly || element.disabled || (element.form && hasProtectedFields(element.form))) return denied();
    const prototype = tag === "input" ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (typeof setter !== "function") return denied();
    setter.call(element, command.value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true, url: window.location.origin };
  }
  if (!["a", "button", "input"].includes(tag) || sensitive.test(identifiers(element)) ||
      sensitive.test((element.innerText ?? element.value ?? "").slice(0, 512)) ||
      element.disabled || element.hasAttribute("download")) return denied();
  if (tag === "a") {
    if (element.target && element.target !== "_self") return denied();
    let target;
    try { target = new URL(element.getAttribute("href"), window.location.href); } catch { return denied(); }
    if (target.protocol !== "https:" || target.origin !== origin || target.username || target.password) return denied();
  } else {
    const type = (element.getAttribute("type") ?? (tag === "button" ? "submit" : "text")).toLowerCase();
    if (!["button", "submit"].includes(type) || (tag === "input" && protectedField(element))) return denied();
    const form = element.form ?? element.closest("form");
    if (form) {
      let action;
      try { action = new URL(form.getAttribute("action") || window.location.href, window.location.href); } catch { return denied(); }
      if (action.protocol !== "https:" || action.origin !== origin || hasProtectedFields(form)) return denied();
    }
  }
  element.click();
  return { ok: true, url: window.location.origin };
}
