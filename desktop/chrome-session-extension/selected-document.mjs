// Chrome serializes this entire function into the extension's ISOLATED world.
// No selectors, script, URLs or generic operations are supplied by the peer.
export function selectedDocument(mode, href, nonce, deadline, query) {
  if (window.top !== window || document.visibilityState !== 'visible' || !window.navigation ||
      location.href !== href || !Number.isFinite(deadline) || Date.now() >= deadline) return null;
  const challenge = /unusual traffic|verify (?:that )?you(?: are|'re) (?:a )?human|checking your browser|(?:verify you(?: are|'re)|i(?: am|'m)) not a robot|just a moment(?:\.\.\.|…)|attention required!|security checkpoint|before you continue to google/i;
  if (/(?:^|\/)(?:sorry|captcha|recaptcha|challenge(?:-platform)?)(?:[/.]|$)/i.test(location.pathname) ||
      challenge.test(document.title.slice(0, 512)) || /captcha|security check|robot check/i.test(document.title.slice(0, 512)) || document.querySelector(
        '[id*="captcha" i], [class*="captcha" i], [data-sitekey], #challenge-form, #challenge-running, .cf-turnstile, form[action*="/sorry/" i], iframe[title*="challenge" i], iframe[src*="captcha" i], iframe[src*="challenges.cloudflare.com" i], [name="g-recaptcha-response"], [name="cf-turnstile-response"]')) return null;
  if (mode === 'mark') {
    globalThis.__dragonsSessionMark?.controller.abort();
    const controller = new AbortController();
    const clear = () => { controller.abort(); delete globalThis.__dragonsSessionMark; };
    for (const event of ['navigate', 'currententrychange']) window.navigation.addEventListener(event, clear, { signal: controller.signal });
    window.addEventListener('pagehide', clear, { signal: controller.signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); }, { signal: controller.signal });
    globalThis.__dragonsSessionMark = { nonce, document, controller };
  }
  const mark = globalThis.__dragonsSessionMark;
  if (!mark || mark.nonce !== nonce || mark.document !== document) return null;
  if (mode === 'mark' || mode === 'check') return true;
  if (!document.body || (mode !== 'read' && mode !== 'google')) return null;

  const sensitive = /pass(?:word|code)?|secret|token|auth|otp|one.?time|2fa|mfa|verif|security.?code|cvv|cvc|card|credit|debit|payment|iban|routing|account|pin\b|login|username|private/i;
  const excluded = 'form, input, select, option, textarea, button, label, output, [contenteditable], [role="form"], [role="textbox"], [role="combobox"], [inert], [data-private], [hidden], [aria-hidden="true" i], script, style, noscript, template, iframe, object, canvas';
  const visibleText = node => {
    const parent = node.parentElement;
    if (!parent || parent.closest(excluded)) return '';
    let depth = 0, child = null;
    for (let el = parent; el; child = el, el = el.parentElement) {
      if (++depth > 64 || el.isContentEditable || (el.tagName === 'DETAILS' && !el.open &&
          (!child || child.tagName !== 'SUMMARY' || el.querySelector(':scope > summary') !== child))) return '';
      if (['id', 'class', 'name', 'aria-label', 'autocomplete', 'data-testid'].some(k => sensitive.test(el.getAttribute(k) ?? ''))) return '';
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility !== 'visible' || Number.parseFloat(style.opacity) === 0 || style.contentVisibility === 'hidden') return '';
    }
    const range = document.createRange(); range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return '';
    const value = node.substringData(0, 16384).replace(/\s+/gu, ' ').trim();
    // A marker without its value may introduce a credential in a *later* text node.
    // Dropping just this node (or a private-key header) would expose the remainder.
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:bearer|basic|password|api[ _-]?key|secret|token|passcode|authorization|cookie)\s*[:=]?\s*$/i.test(value)) return null;
    if (/(?:\b(?:bearer|basic)\s+\S+|(?:password|api[ _-]?key|secret|token|passcode|authorization|cookie)\s*[:=]|\b(?:[rs]k-|gh[pousr]_|github_pat_|AKIA)[a-z\d_-]{12,})/i.test(value)) return '';
    return value;
  };
  // Search and read both stop at challenge indicators. Never click or solve one.
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let text = '', visited = 0;
  for (let n; (n = walker.nextNode()) && ++visited <= 4096 && text.length < 16384;) {
    const value = visibleText(n);
    if (value === null) return null;
    if (value) text = (text ? text + ' ' + value : value).slice(0, 16384);
  }
  if (challenge.test(text) || Date.now() >= deadline) return null;
  if (mode === 'read') return text;
  if (location.origin !== 'https://www.google.com' || !['/', '/search'].includes(location.pathname) ||
      typeof query !== 'string' || !query.length || query.trim() !== query || query.length > 256 || /[\p{C}\p{Zl}\p{Zp}]/u.test(query)) return null;
  const dest = new URL('https://www.google.com/search'); dest.searchParams.set('q', query);
  location.assign(dest.href); // The checked document initiates navigation. No tabs.update race or search-success claim.
  return true;
}
