import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import type { AgentTool, ToolExecutionOptions, ToolResult } from "./tools.js";

export type SearchProvider = "brave" | "tavily";
export type WebResearchOptions = {
  /** Explicit trusted-host permission to contact the selected remote search services. */
  allowRemoteSearch?: boolean;
  /** Separate permission to retrieve model-supplied public HTTPS URLs. */
  allowUrlExtraction?: boolean;
  backends?: readonly { provider: SearchProvider; token: (signal: AbortSignal) => Promise<string> }[];
  /** Trusted test transport only. Production uses a DNS-pinned HTTPS connection. */
  fetchImpl?: typeof fetch;
  resolveHost?: (hostname: string, options: { all: true }) => Promise<Array<{ address: string; family: 4 | 6 }>>;
};

const MAX_BODY = 262_144;
const MAX_OUTPUT = 24_000;
const TIMEOUT = 12_000;
const MAX_REDIRECTS = 3;
const bad4 = new BlockList();
for (const [base, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) bad4.addSubnet(base, prefix, "ipv4");
const bad6 = new BlockList();
for (const [base, prefix] of [
  ["::", 128], ["::1", 128], ["::ffff:0:0", 96], ["64:ff9b::", 96],
  ["100::", 64], ["2001::", 32], ["2001:db8::", 32], ["2002::", 16],
  ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) bad6.addSubnet(base, prefix, "ipv6");

export function publicHttpsUrl(value: string): URL {
  if (value.length > 2048 || /[\x00-\x20\x7f\\]/.test(value)) throw new Error("Invalid public HTTPS URL.");
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443" ||
    url.hostname.length > 253 || !url.hostname || url.hostname.endsWith(".") ||
    url.hostname.toLowerCase() === "localhost" || url.hostname.toLowerCase().endsWith(".localhost")) {
    throw new Error("Invalid public HTTPS URL.");
  }
  return url;
}

export function publicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !bad4.check(address, "ipv4");
  if (family === 6) return ipv6Global(address) && !bad6.check(address, "ipv6");
  return false;
}

function ipv6Global(address: string): boolean {
  // 2000::/3 is the allocated global-unicast space. Exclude the special ranges above.
  const first = Number.parseInt(address.split(":")[0], 16);
  return first >= 0x2000 && first <= 0x3fff;
}

function visibleUrl(value: string): string {
  try { const url = publicHttpsUrl(value); url.search = ""; url.hash = ""; return url.toString(); }
  catch { return "[invalid URL]"; }
}

function limitedText(value: string, max = 400): string {
  return value.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export type SafeHttpsOptions = Pick<WebResearchOptions, "fetchImpl" | "resolveHost">;
export type SafeResponse = { status: number; contentType: string; body: string; url: string };

async function withDeadline<T>(run: (signal: AbortSignal) => Promise<T>, execution: ToolExecutionOptions | undefined): Promise<T> {
  const controller = new AbortController();
  const cancel = (): void => controller.abort();
  execution?.signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => { try { execution?.onTimeout?.(); } catch { /* observer */ } controller.abort(); }, TIMEOUT);
  try {
    if (execution?.signal?.aborted) throw new Error("Cancelled.");
    return await Promise.race([run(controller.signal), new Promise<never>((_, reject) => {
      const onAbort = (): void => reject(new Error("Cancelled or timed out."));
      controller.signal.addEventListener("abort", onAbort, { once: true });
      if (controller.signal.aborted) onAbort();
    })]);
  } finally { clearTimeout(timer); execution?.signal?.removeEventListener("abort", cancel); controller.abort(); }
}

async function readResponse(response: Response, maxBytes: number, signal: AbortSignal): Promise<string> {
  if (!response.body) throw new Error("Empty response.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      if (signal.aborted) throw new Error("Cancelled.");
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error("Response too large.");
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally { void reader.cancel().catch(() => {}); }
}

/** All destinations and every redirect are validated before connecting. Production pins the checked DNS address. */
export async function safeHttpsRequest(
  address: string, init: { method?: "GET" | "POST"; body?: string; headers?: Record<string, string> },
  signal: AbortSignal, options: SafeHttpsOptions = {},
): Promise<SafeResponse> {
  let url = publicHttpsUrl(address);
  for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
    if (signal.aborted) throw new Error("Cancelled.");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const resolved: Array<{ address: string; family: number }> = isIP(host) ? [{ address: host, family: isIP(host) }] :
      options.resolveHost ? await options.resolveHost(host, { all: true }) : await lookup(host, { all: true });
    if (signal.aborted) throw new Error("Cancelled.");
    if (!resolved.length || resolved.length > 32 || resolved.some((entry) => !publicAddress(entry.address))) {
      throw new Error("Destination is not a public address.");
    }
    const pinned = resolved[0];
    let status: number;
    let contentType: string;
    let location: string | null;
    let body: string;
    if (options.fetchImpl) {
      // Injection is only for a trusted test transport: ordinary fetch cannot pin a DNS lookup.
      const response = await options.fetchImpl(url, { method: init.method ?? "GET", body: init.body,
        headers: init.headers, redirect: "manual", credentials: "omit", signal });
      status = response.status;
      contentType = response.headers.get("content-type") ?? "";
      location = response.headers.get("location");
      body = status >= 300 && status < 400 ? "" : await readResponse(response, MAX_BODY, signal);
      if (status >= 300 && status < 400) void response.body?.cancel().catch(() => {});
    } else {
      const data = await new Promise<{ status: number; contentType: string; location: string | null; body: string }>((resolve, reject) => {
        const req = httpsRequest(url, { method: init.method ?? "GET", headers: init.headers,
          signal, lookup: (_name, opts, callback) => opts.all ? callback(null, [pinned]) : callback(null, pinned.address, pinned.family),
          agent: false, timeout: TIMEOUT }, (response) => {
          const status = response.statusCode ?? 0;
          const location = typeof response.headers.location === "string" ? response.headers.location : null;
          const contentType = String(response.headers["content-type"] ?? "");
          let size = 0;
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_BODY) { req.destroy(new Error("Response too large.")); return; }
            chunks.push(chunk);
          });
          response.on("end", () => resolve({ status, location, contentType, body: Buffer.concat(chunks).toString("utf8") }));
          response.on("error", reject);
        });
        req.on("error", reject);
        req.on("timeout", () => req.destroy(new Error("Timed out.")));
        req.end(init.body);
      });
      ({ status, contentType, location, body } = data);
    }
    if (status >= 300 && status < 400 && location) {
      if (hops === MAX_REDIRECTS) throw new Error("Too many redirects.");
      const next = publicHttpsUrl(new URL(location, url).toString());
      // Never forward provider credentials or a POST body to another origin.
      if (init.method === "POST" || Object.keys(init.headers ?? {}).some((header) =>
        ["authorization", "proxy-authorization", "cookie", "x-api-key", "x-subscription-token"].includes(header.toLowerCase()))) {
        throw new Error("Credential-bearing redirect refused.");
      }
      url = next;
      continue;
    }
    return { status, contentType, body, url: url.toString() };
  }
  throw new Error("Too many redirects.");
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos|nbsp);/gi, (_match, entity: string) => {
    const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
    if (entity.startsWith("#")) {
      const number = entity[1]?.toLowerCase() === "x" ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
      return Number.isInteger(number) && number > 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff)
        ? String.fromCodePoint(number) : " ";
    }
    return named[entity.toLowerCase()] ?? " ";
  });
}

function cleanHtml(html: string): { title: string; text: string } {
  const title = limitedText(decodeEntities((/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/<[^>]*>/g, "")), 200);
  const main = /<(?:main|article)\b[^>]*>([\s\S]*?)<\/(?:main|article)>/i.exec(html)?.[1] ?? html;
  const text = main.replace(/<!--[^]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|iframe|template|nav|footer|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<\s*(?:br|\/p|\/div|\/h[1-6]|\/li|\/section)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  return { title, text: decodeEntities(text).replace(/[^\S\n]+/g, " ").replace(/\n\s*\n+/g, "\n").trim() };
}

function boundedOutput(value: unknown): ToolResult {
  const serialized = JSON.stringify(value);
  if (Buffer.byteLength(serialized) > MAX_OUTPUT) return { ok: false, output: "Output too large; reduce the requested limit." };
  return { ok: true, output: serialized };
}

function validInput(input: unknown, names: string[]): input is Record<string, unknown> {
  return !!input && typeof input === "object" && !Array.isArray(input) &&
    Object.keys(input).every((key) => names.includes(key));
}

export function createWebResearchTools(options: WebResearchOptions): AgentTool[] {
  const backends = options.backends ?? [];
  if (backends.length > 4 || new Set(backends.map((backend) => backend.provider)).size !== backends.length ||
    backends.some((backend) => !["brave", "tavily"].includes(backend.provider) || typeof backend.token !== "function")) {
    throw new Error("Invalid web search backends.");
  }
  if (backends.length && options.allowRemoteSearch !== true) throw new Error("Remote search requires explicit opt-in.");
  const tools: AgentTool[] = [];
  if (backends.length) tools.push({
    name: "web_search", operation: "READ", description: "Search opted-in Brave/Tavily services; returns cited public URLs and short snippets.",
    inputSchema: { type: "object", properties: { query: { type: "string", maxLength: 256 }, backend: { type: "string", enum: backends.map((b) => b.provider) }, limit: { type: "integer", minimum: 1, maximum: 10 } }, required: ["query", "backend"], additionalProperties: false },
    async execute(input, execution) {
      if (!validInput(input, ["query", "backend", "limit"]) || typeof input.query !== "string" ||
        !input.query.trim() || input.query.length > 256 || typeof input.backend !== "string" ||
        (input.limit !== undefined && (!Number.isInteger(input.limit) || (input.limit as number) < 1 || (input.limit as number) > 10))) {
        return { ok: false, output: "Invalid search request." };
      }
      const backend = backends.find((item) => item.provider === input.backend);
      if (!backend) return { ok: false, output: "Search backend is not enabled." };
      try {
        return await withDeadline(async (signal) => {
          const token = await backend.token(signal);
          if (signal.aborted || !/^[\x21-\x7e]{8,4096}$/.test(token)) throw new Error("Search unavailable.");
          const limit = (input.limit as number | undefined) ?? 5;
          const brave = backend.provider === "brave";
          const endpoint = brave ? `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(input.query as string)}&count=${limit}` :
            "https://api.tavily.com/search";
          const response = await safeHttpsRequest(endpoint, brave
            ? { headers: { accept: "application/json", "x-subscription-token": token } }
            : { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
              body: JSON.stringify({ query: input.query, max_results: limit }) }, signal, options);
          if (response.status !== 200 || !/\bapplication\/json\b/i.test(response.contentType)) throw new Error("Search unavailable.");
          const data: unknown = JSON.parse(response.body);
          const object = data && typeof data === "object" ? data as Record<string, unknown> : {};
          const web = object.web && typeof object.web === "object" ? object.web as Record<string, unknown> : {};
          const entries = brave ? web.results : object.results;
          if (!Array.isArray(entries)) throw new Error("Search unavailable.");
          const results = entries.slice(0, limit).flatMap((item: unknown) => {
            if (!item || typeof item !== "object") return [];
            const entry = item as Record<string, unknown>;
            if (typeof entry.url !== "string") return [];
            try {
              if (entry.url.includes(token)) return [];
              publicHttpsUrl(entry.url);
              const url = visibleUrl(entry.url);
              if (url.includes(token)) return []; // Do not emit or fabricate a credential-bearing citation.
              return [{ title: limitedText(String(entry.title ?? "").replaceAll(token, "[redacted]"), 160), url,
                snippet: limitedText(String(brave ? entry.description ?? "" : entry.content ?? "").replaceAll(token, "[redacted]"), 500) }];
            } catch { return []; }
          });
          return boundedOutput({ backend: backend.provider, results });
        }, execution);
      } catch { return { ok: false, output: "Search failed, cancelled, or timed out." }; }
    },
  });
  if (options.allowUrlExtraction === true) tools.push({
    name: "web_extract", operation: "READ", description: "Extract bounded readable text from a public HTTPS page with a source citation.",
    inputSchema: { type: "object", properties: { url: { type: "string", maxLength: 2048 } }, required: ["url"], additionalProperties: false },
    async execute(input, execution) {
      if (!validInput(input, ["url"]) || typeof input.url !== "string") return { ok: false, output: "Invalid extraction request." };
      try {
        publicHttpsUrl(input.url);
        return await withDeadline(async (signal) => {
          const response = await safeHttpsRequest(input.url as string, { headers: { accept: "text/html, text/plain" } }, signal, options);
          if (response.status !== 200) throw new Error("Fetch failed.");
          if (!/^text\/(?:html|plain)\b/i.test(response.contentType)) throw new Error("Unsupported content type.");
          const content = /^text\/html\b/i.test(response.contentType) ? cleanHtml(response.body) :
            { title: "", text: response.body.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ").trim() };
          return boundedOutput({ title: content.title, url: visibleUrl(response.url), content: content.text.slice(0, 18_000),
            truncated: content.text.length > 18_000 });
        }, execution);
      } catch { return { ok: false, output: "Extraction failed, refused, cancelled, or timed out." }; }
    },
  });
  return tools;
}
