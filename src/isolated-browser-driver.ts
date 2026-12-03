import { lookup } from "node:dns/promises";
import type { Duplex } from "node:stream";
import type { BrowserClickTarget, BrowserDriver, BrowserField, BrowserSession } from "./browser-automation.js";
import { BrowserCdpSocket } from "./browser-cdp-socket.js";

const CLOSED = "Isolated browser CDP connection closed.";
const LIMIT = 256 * 1024;
const SENSITIVE = /pass(?:word|code)?|secret|token|auth|otp|one.?time|2fa|mfa|verification|security.?code|cvv|cvc|csc|card|credit|debit|payment|expir|iban|routing|account.?number|pin\b/i;
type Reply = Record<string, unknown>;
type Pending = { resolve: (value: Reply) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };
export type IsolatedBrowserDriverOptions = {
  /** The trusted host owns the fresh isolated container and this private stdio bridge. */
  connectCdpWebSocket: () => Promise<Duplex>;
  ownsEndpoint: (endpoint: string) => boolean | Promise<boolean>;
  /** Trusted-host test opt-in. The PNG is returned without pixel redaction. */
  allowUnmaskedScreenshots?: boolean;
  /** Deterministic tests only; production resolves all addresses before authorizing. */
  resolveAddresses?: (hostname: string) => Promise<readonly string[]>;
};

class CdpConnection {
  private id = 0;
  private pending = new Map<number, Pending>();
  private closed = false;
  private readonly socket: BrowserCdpSocket;
  constructor(stream: Duplex) { this.socket = new BrowserCdpSocket(stream, this.onMessage, this.close); }
  private onMessage = (text: string): void => {
    if (Buffer.byteLength(text) > LIMIT) { this.close(); return; }
    let value: unknown;
    try { value = JSON.parse(text); } catch { this.close(); return; }
    if (!value || typeof value !== "object" || Array.isArray(value)) { this.close(); return; }
    const reply = value as Reply;
    if (!Number.isSafeInteger(reply.id)) return; // unsolicited events are not retained
    const pending = this.pending.get(reply.id as number);
    if (!pending) return;
    clearTimeout(pending.timer); this.pending.delete(reply.id as number);
    if (reply.error || !reply.result || typeof reply.result !== "object" || Array.isArray(reply.result)) pending.reject(new Error("Isolated browser CDP command failed."));
    else pending.resolve(reply.result as Reply);
  };
  command(method: string, params: Reply = {}, sessionId?: string): Promise<Reply> {
    if (this.closed || this.pending.size >= 16) return Promise.reject(new Error(CLOSED));
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.close(); reject(new Error(CLOSED)); }, 20_000);
      this.pending.set(id, { resolve, reject, timer });
      try { this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }
      catch { this.close(); }
    });
  }
  close = (): void => {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error(CLOSED)); }
    this.pending.clear(); this.socket?.close();
  };
}

function endpointAllowed(endpoint: string): boolean {
  if (typeof endpoint !== "string" || endpoint.length > 512 || /[\x00-\x20\x7f\\]/.test(endpoint)) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "ws:" && url.hostname === "127.0.0.1" && url.port === "9222" &&
      /^\/devtools\/browser\/[a-zA-Z0-9-]{1,128}$/.test(url.pathname) && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}
function safeUrl(raw: string): URL {
  if (typeof raw !== "string" || !raw || raw.length > 2048 || /[^\x21-\x7e]/.test(raw) || raw.includes("\\")) throw new Error("Unsafe browser destination.");
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || !/^[a-z0-9.-]+$/.test(url.hostname)) throw new Error("Unsafe browser destination.");
  return url;
}
const SNAPSHOT = `(() => {
  const selector = ARG;
  if (document.querySelectorAll('iframe,frame').length) return null;
  let nodes;
  try { nodes = document.querySelectorAll(selector); } catch { return null; }
  if (nodes.length !== 1) return null;
  const el = nodes[0];
  if (!el.isConnected || el.getRootNode() !== document) return null;
  const label = (el.labels ? Array.from(el.labels).map(x => x.textContent).join(' ') : el.textContent || '').trim().slice(0, 512);
  const form = el.form || el.closest('form');
  return {tagName: el.tagName.toLowerCase(), type: el.getAttribute('type') || undefined,
    name: el.getAttribute('name') || undefined, id: el.id || undefined, label,
    autocomplete: el.getAttribute('autocomplete') || undefined,
    formAction: form ? form.action : undefined, href: el.getAttribute('href') ? el.href : undefined,
    target: el.getAttribute('target') || undefined, hasForm: !!form || !!el.getAttribute('form'),
    disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
    hasSensitiveFields: !!(form && Array.from(form.querySelectorAll('input,textarea')).some(x =>
      /pass(?:word|code)?|secret|token|auth|otp|one.?time|2fa|mfa|verification|security.?code|cvv|cvc|csc|card|credit|debit|payment|expir|iban|routing|account.?number|pin\\b/i.test([x.type,x.name,x.id,x.autocomplete].join(' '))))};
})()`;
const READ = `(() => {
  if (document.querySelectorAll('iframe,frame').length) return null;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let text = '', node;
  while ((node = walker.nextNode()) && text.length < 16000) {
    const el = node.parentElement;
    if (!el || el.closest('script,style,template,noscript,input,textarea,select,[contenteditable], [hidden], [aria-hidden="true"]')) continue;
    if (!el.getClientRects().length || getComputedStyle(el).visibility !== 'visible' || getComputedStyle(el).display === 'none') continue;
    if (/pass(?:word|code)?|secret|token|auth|otp|one.?time|2fa|mfa|verification|security.?code|cvv|cvc|csc|card|credit|debit|payment|expir|iban|routing|account.?number|pin\\b/i.test([el.id,el.getAttribute('class'),el.getAttribute('autocomplete')].join(' '))) continue;
    text += node.textContent.slice(0, 16000 - text.length) + ' ';
  }
  return text;
})()`;
function actionScript(selector: string, expected: Reply, mode: "click" | "fill", value?: string): string {
  // Fixed script only. JSON literals are data, never model-supplied JavaScript source.
  const snapshot = SNAPSHOT.replace("ARG", JSON.stringify(selector));
  return `(() => { const before = ${snapshot}; const expected = ${JSON.stringify(expected)};
    if (!before || !Object.keys(expected).every(key => before[key] === expected[key]) ||
        Object.keys(before).some(key => before[key] !== undefined && !Object.prototype.hasOwnProperty.call(expected, key))) return false;
    const el = document.querySelector(${JSON.stringify(selector)});
    if (${JSON.stringify(mode)} === 'click') { el.click(); return true; }
    const setter = Object.getOwnPropertyDescriptor(${mode === "fill" ? "el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype" : "HTMLInputElement.prototype"}, 'value').set;
    setter.call(el, ${JSON.stringify(value ?? "")});
    el.dispatchEvent(new Event('input', {bubbles:true}));
    el.dispatchEvent(new Event('change', {bubbles:true}));
    return true;
  })()`;
}

export function createIsolatedBrowserDriver(options: IsolatedBrowserDriverOptions): BrowserDriver {
  if (!options || typeof options.ownsEndpoint !== "function" || typeof options.connectCdpWebSocket !== "function") throw new Error("Browser bridge ownership attestation required.");
  const resolve = options.resolveAddresses ?? (async (host: string) => (await lookup(host, { all: true })).map(item => item.address));
  return { async open({ endpoint, authorizeRequest, signal }): Promise<BrowserSession> {
    if (!endpointAllowed(endpoint) || typeof authorizeRequest !== "function" || signal.aborted) throw new Error("Untrusted browser endpoint.");
    if (await options.ownsEndpoint(endpoint) !== true || signal.aborted) throw new Error("Browser endpoint is not owned by this bridge.");
    const connecting = options.connectCdpWebSocket();
    const stream = await new Promise<Duplex>((resolveStream, rejectStream) => {
      const cancelled = (): void => { signal.removeEventListener("abort", cancelled); rejectStream(new Error(CLOSED)); };
      signal.addEventListener("abort", cancelled, { once: true });
      if (signal.aborted) cancelled();
      void connecting.then(socket => {
        signal.removeEventListener("abort", cancelled);
        if (signal.aborted) { socket.destroy(); rejectStream(new Error(CLOSED)); }
        else resolveStream(socket);
      }, error => { signal.removeEventListener("abort", cancelled); rejectStream(error); });
    });
    if (signal.aborted) { stream.destroy(); throw new Error(CLOSED); }
    const cdp = new CdpConnection(stream);
    let closed = false;
    let contextId: string | undefined;
    let targetId: string | undefined;
    let sessionId: string | undefined;
    const abort = (): void => { closed = true; cdp.close(); };
    signal.addEventListener("abort", abort, { once: true });
    const check = (action?: AbortSignal): void => { if (closed || signal.aborted || action?.aborted) { cdp.close(); throw new Error(CLOSED); } };
    const allowed = async (raw: string, action?: AbortSignal): Promise<string> => {
      check(action);
      const url = safeUrl(raw);
      const addresses = await resolve(url.hostname);
      check(action);
      if (!addresses.length || !authorizeRequest(url.href, addresses)) throw new Error("Browser destination denied.");
      return url.href;
    };
    const page = async (action?: AbortSignal): Promise<{ frameId: string; url: string; loaderId?: string }> => {
      check(action);
      const tree = await cdp.command("Page.getFrameTree", {}, sessionId);
      check(action);
      const root = tree.frameTree as { frame?: { id?: unknown; url?: unknown; loaderId?: unknown }; childFrames?: unknown } | undefined;
      if (!root || typeof root.frame?.id !== "string" || typeof root.frame.url !== "string" || Array.isArray(root.childFrames) && root.childFrames.length > 0) throw new Error("Browser frame unavailable.");
      return { frameId: root.frame.id, url: await allowed(root.frame.url, action), loaderId: typeof root.frame.loaderId === "string" ? root.frame.loaderId : undefined };
    };
    const evaluate = async (script: string, action?: AbortSignal): Promise<unknown> => {
      const frame = await page(action);
      const world = await cdp.command("Page.createIsolatedWorld", { frameId: frame.frameId, worldName: "dragons-safe-browser" }, sessionId);
      check(action);
      if (!Number.isSafeInteger(world.executionContextId)) throw new Error("Browser isolated world unavailable.");
      const result = await cdp.command("Runtime.evaluate", { expression: script, contextId: world.executionContextId, returnByValue: true, awaitPromise: false }, sessionId);
      check(action);
      if (result.exceptionDetails || !result.result || typeof result.result !== "object") throw new Error("Browser evaluation failed.");
      return (result.result as Reply).value;
    };
    try {
      const context = await cdp.command("Target.createBrowserContext", { disposeOnDetach: true });
      check();
      if (typeof context.browserContextId !== "string" || !context.browserContextId) throw new Error(CLOSED);
      contextId = context.browserContextId;
      const target = await cdp.command("Target.createTarget", { url: "about:blank", browserContextId: contextId });
      check();
      if (typeof target.targetId !== "string" || !target.targetId) throw new Error(CLOSED);
      targetId = target.targetId;
      const attached = await cdp.command("Target.attachToTarget", { targetId, flatten: true });
      check();
      if (typeof attached.sessionId !== "string" || !attached.sessionId) throw new Error(CLOSED);
      sessionId = attached.sessionId;
      await cdp.command("Page.enable", {}, sessionId);
      check();
    } catch (error) { signal.removeEventListener("abort", abort); cdp.close(); throw error; }
    let busy = false;
    const run = async <T>(action: AbortSignal, operation: () => Promise<T>): Promise<T> => {
      check(action);
      if (busy) throw new Error("Browser operation in progress.");
      busy = true;
      const cancelled = (): void => { cdp.close(); closed = true; };
      action.addEventListener("abort", cancelled, { once: true });
      try { const result = await operation(); check(action); return result; }
      finally { action.removeEventListener("abort", cancelled); busy = false; }
    };
    const inspect = async (selector: string, action: AbortSignal): Promise<Reply | undefined> => {
      if (typeof selector !== "string" || !selector || selector.length > 256 || /[\x00-\x1f\x7f]/.test(selector) || SENSITIVE.test(selector)) return;
      const result = await evaluate(SNAPSHOT.replace("ARG", JSON.stringify(selector)), action);
      return result && typeof result === "object" && !Array.isArray(result) ? result as Reply : undefined;
    };
    const benign = (details: Reply): boolean => [details.type, details.name, details.id, details.label, details.autocomplete, details.formAction].every(v => v === undefined || typeof v === "string" && v.length <= 512 && !SENSITIVE.test(v));
    return {
      navigate: (raw, action) => run(action, async () => {
        const url = await allowed(raw, action);
        const result = await cdp.command("Page.navigate", { url }, sessionId);
        check(action);
        if (result.errorText || typeof result.frameId !== "string") throw new Error("Browser navigation failed.");
        // Do not report an old frame (or about:blank) as a successful navigation.
        for (let attempt = 0; attempt < 20; attempt++) {
          check(action);
          const tree = await cdp.command("Page.getFrameTree", {}, sessionId);
          const root = tree.frameTree as { frame?: { id?: unknown; url?: unknown; loaderId?: unknown }; childFrames?: unknown } | undefined;
          if (!root || typeof root.frame?.id !== "string" || Array.isArray(root.childFrames) && root.childFrames.length > 0) throw new Error("Browser frame unavailable.");
          if (typeof root.frame.url === "string" && (typeof result.loaderId === "string" && root.frame.loaderId === result.loaderId || root.frame.url === url)) {
            const destination = await allowed(root.frame.url, action);
            if (await evaluate('document.readyState === "complete"', action) === true && (await page(action)).url === destination) {
              return { url: destination };
            }
          }
          await new Promise<void>(resolve => setTimeout(resolve, 100));
        }
        throw new Error("Browser navigation unavailable.");
      }),
      read: (action) => run(action, async () => {
        const result = await evaluate(READ, action);
        if (typeof result !== "string" || Buffer.byteLength(result) > 64 * 1024) throw new Error("Browser read unavailable.");
        return { url: (await page(action)).url, text: result };
      }),
      click: (selector, accept, action) => run(action, async () => {
        const details = await inspect(selector, action);
        const url = (await page(action)).url;
        if (!details || !benign(details) || details.disabled !== false || details.hasSensitiveFields !== false || details.hasForm !== false ||
            !["a", "button"].includes(details.tagName as string) || details.target && details.target !== "_self" ||
            details.tagName === "a" && typeof details.href !== "string") return { url, accepted: false };
        if (details.href) await allowed(details.href as string, action);
        if (!accept(details as BrowserClickTarget)) return { url, accepted: false };
        if (await evaluate(actionScript(selector, details, "click"), action) !== true) return { url, accepted: false };
        return { url: (await page(action)).url, accepted: true };
      }),
      fill: (selector, value, accept, action) => run(action, async () => {
        const details = await inspect(selector, action);
        const url = (await page(action)).url;
        if (!details || !benign(details) || details.disabled !== false || !["input", "textarea"].includes(details.tagName as string) ||
            details.tagName === "input" && ![undefined, "text", "search", "email"].includes(details.type as string | undefined) ||
            typeof value !== "string" || value.length > 2048 || /[\x00-\x1f\x7f]/.test(value) || SENSITIVE.test(value)) return { url, accepted: false };
        if (!accept(details as BrowserField)) return { url, accepted: false };
        if (await evaluate(actionScript(selector, details, "fill", value), action) !== true) return { url, accepted: false };
        return { url: (await page(action)).url, accepted: true };
      }),
      screenshot: (action) => run(action, async () => {
        if (options.allowUnmaskedScreenshots !== true) throw new Error("Browser screenshot unavailable without trusted-host opt-in.");
        const url = (await page(action)).url;
        const result = await cdp.command("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }, sessionId);
        check(action);
        const data = result.data;
        if (typeof data !== "string" || data.length < 12 || data.length > 174_764 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
          throw new Error("Invalid browser screenshot.");
        }
        const png = Buffer.from(data, "base64");
        if (png.byteLength > 128 * 1024 || !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || (await page(action)).url !== url) {
          throw new Error("Invalid browser screenshot.");
        }
        return { url, png };
      }),
      async close() {
        if (closed) return;
        closed = true; signal.removeEventListener("abort", abort);
        // The transport may already have closed after a timeout or remote failure.
        // Container termination is the authoritative cleanup path in the host.
        try { if (contextId) await cdp.command("Target.disposeBrowserContext", { browserContextId: contextId }); }
        catch { /* A disconnected CDP socket cannot dispose its context. */ }
        finally { cdp.close(); }
      },
    };
  } };
}
