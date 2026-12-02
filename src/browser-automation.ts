import { isIP } from "node:net";
import type { AgentTool, ToolExecutionOptions, ToolResult } from "./tools.js";
import { RuntimeTextRedactor } from "./runtime-redaction.js";
import { publicAddress } from "./web-research.js";

/** Only a trusted host may supply this driver. It MUST own a freshly isolated browser/profile,
 * not attach to a user's ordinary CDP browser. It MUST enforce authorizeRequest for every
 * request (including redirects, frames, workers, subresources and WebSockets), pin the checked
 * DNS answer to the actual connection, and abort outstanding commands on signal/close.
 * A driver that does not implement those requirements is not a security boundary.
 */
export interface BrowserDriver {
  open(config: { endpoint: string; authorizeRequest: (url: string, addresses: readonly string[]) => boolean; signal: AbortSignal }): Promise<BrowserSession>;
}

export interface BrowserSession {
  navigate(url: string, signal: AbortSignal): Promise<{ url: string }>;
  read(signal: AbortSignal): Promise<{ url: string; text: string }>;
  /** Driver MUST inspect target and evaluate accept atomically before click (including form
   * submissions and navigation). Do not allow script evaluation or browser keyboard shortcuts. */
  click(selector: string, accept: (target: BrowserClickTarget) => boolean, signal: AbortSignal): Promise<{ url: string; accepted: boolean }>;
  /** Inspect and fill MUST be one atomic operation in the driver: recheck the SAME element
   * immediately before setting its value. Never use keyboard/paste or browser autofill. */
  fill(selector: string, value: string, accept: (field: BrowserField) => boolean, signal: AbortSignal): Promise<{ url: string; accepted: boolean }>;
  /** Driver MUST mask input values, autofill UI and known sensitive elements before capture. */
  screenshot(signal: AbortSignal): Promise<{ url: string; png: Uint8Array }>;
  close(): Promise<void>;
}

export type BrowserClickTarget = { tagName: string; type?: string; name?: string; id?: string; label?: string; formAction?: string; hasSensitiveFields?: boolean };

export type BrowserField = {
  tagName: string;
  type?: string;
  autocomplete?: string;
  name?: string;
  id?: string;
  label?: string;
  formAction?: string;
};

export type BrowserOptions = {
  /** Trusted host's isolated CDP endpoint, never model-provided. */
  connection: { kind: "local"; websocketUrl: string } | { kind: "cloud"; websocketUrl: string; trustedHost: string };
  driver: BrowserDriver;
  /** Fixed HTTPS origins selected by the trusted host. Redirects outside them are denied. */
  allowedOrigins: readonly string[];
  timeoutMilliseconds?: number;
  maxOutputBytes?: number;
};

export type BrowserTools = AgentTool[] & { dispose(): Promise<void> };
const MAX_SCREENSHOT = 131_072;
const MAX_TEXT = 16_384;
const MAX_URL = 2048;
const MAX_SELECTOR = 256;
const BLOCKED_FIELD = /pass(?:word|code)?|secret|token|auth|otp|one.?time|2fa|mfa|verification|security.?code|cvv|cvc|csc|card|credit|debit|payment|expir|iban|routing|account.?number|pin\b/i;
function exactOrigin(value: string): string {
  if (typeof value !== "string" || value.length > MAX_URL || /[^\x21-\x7e]/.test(value)) throw new Error("Invalid browser origin.");
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/" || url.port ||
    !/^[a-z0-9.-]+$/.test(url.hostname) || !url.hostname.includes(".") || isIP(url.hostname) ||
    /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion)$/.test(url.hostname) || url.origin !== value) throw new Error("Invalid browser origin.");
  return url.origin;
}

function safeUrl(value: string, origins: ReadonlySet<string>): URL {
  if (typeof value !== "string" || value.length > MAX_URL || /[^\x21-\x7e]/.test(value) || value.includes("\\")) throw new Error("Unsafe browser destination.");
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || !origins.has(url.origin) ||
      isIP(url.hostname) || !/^[a-z0-9.-]+$/.test(url.hostname)) throw new Error("Unsafe browser destination.");
  return url;
}

function endpoint(options: BrowserOptions["connection"]): string {
  const raw = options.websocketUrl;
  if (typeof raw !== "string" || raw.length > MAX_URL || /[\x00-\x20\x7f]/.test(raw) || raw.includes("\\")) throw new Error("Invalid browser connection.");
  const url = new URL(raw);
  if (url.username || url.password || url.hash || !/^\/devtools\/(?:browser|page)\/[a-zA-Z0-9-]{1,128}$/.test(url.pathname)) {
    if (options.kind === "local" || url.hash || url.username || url.password) throw new Error("Invalid browser connection.");
  }
  if (options.kind === "local") {
    if (url.protocol !== "ws:" || !["127.0.0.1", "[::1]"].includes(url.hostname) || !/^\d{2,5}$/.test(url.port) ||
        Number(url.port) < 1024 || url.search) throw new Error("Local browser requires a literal loopback CDP endpoint.");
  } else {
    if (url.protocol !== "wss:" || url.port || url.hostname !== options.trustedHost ||
      !/^[a-z0-9.-]+$/.test(options.trustedHost) || !options.trustedHost.includes(".") || isIP(options.trustedHost)) throw new Error("Cloud browser requires a trusted WSS host.");
  }
  return raw;
}

function plainInput(input: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const fields = input as Record<string, unknown>;
  if (Object.keys(fields).some((key) => !keys.includes(key))) return;
  return fields;
}

function clickSafe(target: BrowserClickTarget): boolean {
  if (!target || typeof target !== "object" || target.hasSensitiveFields !== false ||
      typeof target.tagName !== "string" || !["button", "a", "input"].includes(target.tagName.toLowerCase())) return false;
  return [target.type, target.name, target.id, target.label, target.formAction].every((v) => v === undefined || (typeof v === "string" && v.length <= 512 && !BLOCKED_FIELD.test(v)));
}

function fieldSafe(field: BrowserField): boolean {
  if (!field || typeof field !== "object" || !["input", "textarea"].includes(field.tagName?.toLowerCase())) return false;
  if (field.tagName.toLowerCase() === "input" && !["text", "search", "email"].includes((field.type ?? "text").toLowerCase())) return false;
  return [field.type, field.autocomplete, field.name, field.id, field.label, field.formAction].every((v) => v === undefined || (typeof v === "string" && v.length <= 512 && !BLOCKED_FIELD.test(v)));
}

function cleanText(text: string, maxBytes: number): string {
  const redactor = new RuntimeTextRedactor();
  const capped = Buffer.from(text, "utf8").subarray(0, Math.min(maxBytes, MAX_TEXT)).toString("utf8");
  return (redactor.push(capped) + redactor.finish()).slice(0, MAX_TEXT);
}

/** Opt-in only. The host owns the trusted driver, allowlist and eventual disposal. */
export function createBrowserTools(options: BrowserOptions): BrowserTools {
  if (!options || !options.driver || typeof options.driver.open !== "function") throw new Error("Browser driver required.");
  const ws = endpoint(options.connection);
  if (!Array.isArray(options.allowedOrigins) || !options.allowedOrigins.length || options.allowedOrigins.length > 16) throw new Error("Browser origins required.");
  const origins = new Set(options.allowedOrigins.map(exactOrigin));
  if (origins.size !== options.allowedOrigins.length) throw new Error("Duplicate browser origin.");
  const timeout = options.timeoutMilliseconds ?? 10_000;
  const maxOutput = options.maxOutputBytes ?? 180_000;
  if (!Number.isInteger(timeout) || timeout < 100 || timeout > 30_000 || !Number.isInteger(maxOutput) || maxOutput < 256 || maxOutput > 180_000) throw new Error("Invalid browser bounds.");
  let session: BrowserSession | undefined;
  let active: AbortController | undefined;
  let busy = false;
  let disposed = false;
  // Opening/using a CDP session can mutate it even during a read: every tool is EXECUTE.
  const invoke = async (input: unknown, keys: readonly string[], action: (s: BrowserSession, fields: Record<string, unknown>, signal: AbortSignal) => Promise<string>, execution?: ToolExecutionOptions, binary = false): Promise<ToolResult> => {
    const fields = plainInput(input, keys);
    if (!fields) return { ok: false, output: "Invalid browser arguments." };
    if (busy || disposed) return { ok: false, output: "Browser session unavailable." };
    if (execution?.signal?.aborted) return { ok: false, output: "Browser request cancelled." };
    busy = true;
    const controller = new AbortController();
    active = controller;
    let expired = false;
    const abort = (): void => controller.abort();
    execution?.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => { expired = true; try { execution?.onTimeout?.(); } catch { /* observer only */ } controller.abort(); }, timeout);
    let cancel!: () => void;
    const cancelled = new Promise<never>((_, reject) => { cancel = () => reject(new Error("cancelled")); controller.signal.addEventListener("abort", cancel, { once: true }); });
    const work = async (): Promise<string> => {
      if (!session) {
        const opened = await options.driver.open({ endpoint: ws, signal: controller.signal, authorizeRequest: (url, addresses) => {
          try { safeUrl(url, origins); return Array.isArray(addresses) && addresses.length > 0 && addresses.every(publicAddress); }
          catch { return false; }
        } });
        if (controller.signal.aborted || disposed) { void opened.close().catch(() => {}); throw new Error("cancelled"); }
        session = opened;
      }
      return await action(session, fields, controller.signal);
    };
    try {
      const output = await Promise.race([work(), cancelled]);
      if (controller.signal.aborted || disposed) throw new Error("cancelled");
      if (Buffer.byteLength(output, "utf8") > maxOutput) throw new Error("Oversized browser output.");
      return { ok: true, output: binary ? output : cleanText(output, Math.min(maxOutput, MAX_TEXT)) };
    } catch {
      const closing = session; session = undefined;
      if (closing) await closing.close().catch(() => {});
      if (controller.signal.aborted) {
        disposed = true;
        return { ok: false, output: expired ? "Browser request timed out; session closed." : "Browser request cancelled; session closed." };
      }
      return { ok: false, output: "Browser request failed." };
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener("abort", cancel);
      execution?.signal?.removeEventListener("abort", abort);
      if (active === controller) active = undefined;
      busy = false;
    }
  };
  const shownUrl = (raw: string): string => safeUrl(raw, origins).origin;
  const stringArg = (fields: Record<string, unknown>, key: string, max: number): string => {
    const value = fields[key];
    if (typeof value !== "string" || !value.length || value.length > max || /[\x00-\x1f\x7f]/.test(value)) throw new Error("Invalid browser argument.");
    return value;
  };
  const tools: AgentTool[] = [
    { name: "browser_navigate", operation: "EXECUTE", description: "Navigate isolated browser to a host-allowlisted HTTPS URL. Redirects outside allowlist are blocked.", inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"], additionalProperties: false },
      execute: (input, ctx) => invoke(input, ["url"], async (s, f, signal) => { const url = safeUrl(stringArg(f, "url", MAX_URL), origins); const result = await s.navigate(url.href, signal); return `Navigated to ${shownUrl(result.url)}`; }, ctx) },
    { name: "browser_read", operation: "EXECUTE", description: "Read bounded visible text from the isolated browser (not raw HTML, cookies or credentials).", inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: (input, ctx) => invoke(input, [], async (s, _f, signal) => { const result = await s.read(signal); return `${shownUrl(result.url)}\n${cleanText(result.text, maxOutput)}`; }, ctx) },
    { name: "browser_click", operation: "EXECUTE", description: "Click an element in the isolated browser. Never submit passwords, payment data or one-time codes.", inputSchema: { type: "object", properties: { selector: { type: "string" } }, required: ["selector"], additionalProperties: false },
      execute: (input, ctx) => invoke(input, ["selector"], async (s, f, signal) => {
        const selector = stringArg(f, "selector", MAX_SELECTOR);
        if (BLOCKED_FIELD.test(selector)) throw new Error("Sensitive target excluded.");
        const result = await s.click(selector, clickSafe, signal);
        if (!result.accepted) throw new Error("Sensitive target excluded.");
        return `Clicked element at ${shownUrl(result.url)}`;
      }, ctx) },
    { name: "browser_fill", operation: "EXECUTE", description: "Fill a non-sensitive text field only; passwords, payment details and verification codes are forbidden.", inputSchema: { type: "object", properties: { selector: { type: "string" }, value: { type: "string" } }, required: ["selector", "value"], additionalProperties: false },
      execute: (input, ctx) => invoke(input, ["selector", "value"], async (s, f, signal) => {
        const selector = stringArg(f, "selector", MAX_SELECTOR);
        const value = stringArg(f, "value", 2048);
        if (BLOCKED_FIELD.test(selector) || BLOCKED_FIELD.test(value)) throw new Error("Sensitive value excluded.");
        const result = await s.fill(selector, value, fieldSafe, signal);
        if (!result.accepted) throw new Error("Sensitive field excluded.");
        return `Filled non-sensitive field at ${shownUrl(result.url)}`;
      }, ctx) },
    { name: "browser_screenshot", operation: "EXECUTE", description: "Capture a bounded PNG from a trusted browser driver. Unmasked pixels may contain sensitive information; use only with explicit test consent.", inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: (input, ctx) => invoke(input, [], async (s, _f, signal) => {
        const result = await s.screenshot(signal);
        if (!(result.png instanceof Uint8Array) || result.png.byteLength > MAX_SCREENSHOT || result.png.byteLength < 8 ||
            !Buffer.from(result.png.subarray(0, 8)).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error("Invalid screenshot.");
        // Tool outputs are text-only; this bounded PNG may enter model context or session records.
        return `${shownUrl(result.url)}\nimage/png;base64,${Buffer.from(result.png).toString("base64")}`;
      }, ctx, true) },
  ];
  // Host MUST call dispose at run end. Closing an injected driver session is not an OS sandbox.
  for (const tool of tools) tool.approvalMode = "per_call";
  return Object.assign(tools, { async dispose(): Promise<void> { disposed = true; active?.abort(); const closing = session; session = undefined; if (closing) await closing.close(); } });
}

