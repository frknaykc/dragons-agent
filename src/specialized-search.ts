import type { AgentTool } from "./tools.js";
import { publicHttpsUrl, safeHttpsRequest, type SafeHttpsOptions } from "./web-research.js";

/** Official X API v2 recent search only. Credentials are supplied by a trusted host callback, never model input. */
export type SpecializedSearchOptions = SafeHttpsOptions & {
  allowRemoteSearch: true;
  x: { bearerToken: (signal: AbortSignal) => Promise<string> };
};

function sanitize(text: string, max: number): string {
  return text.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function createSpecializedSearchTools(options: SpecializedSearchOptions): AgentTool[] {
  if (options.allowRemoteSearch !== true || typeof options.x?.bearerToken !== "function") {
    throw new Error("X search requires explicit opt-in and a trusted credential provider.");
  }
  return [{
    name: "x_search_recent", operation: "READ",
    description: "Search recent public posts via the official X API v2. Requires a trusted configured API credential; no scraping or account login.",
    inputSchema: { type: "object", properties: { query: { type: "string", maxLength: 256 }, limit: { type: "integer", minimum: 10, maximum: 100 } },
      required: ["query"], additionalProperties: false },
    async execute(input, execution) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, output: "Invalid X search request." };
      const record = input as Record<string, unknown>;
      if (Object.keys(record).some((key) => !["query", "limit"].includes(key)) ||
        typeof record.query !== "string" || !record.query.trim() || record.query.length > 256 ||
        (record.limit !== undefined && (!Number.isInteger(record.limit) || (record.limit as number) < 10 || (record.limit as number) > 100))) {
        return { ok: false, output: "Invalid X search request." };
      }
      const controller = new AbortController();
      const cancel = (): void => controller.abort();
      execution?.signal?.addEventListener("abort", cancel, { once: true });
      const timer = setTimeout(() => { try { execution?.onTimeout?.(); } catch { /* observer */ } controller.abort(); }, 12_000);
      try {
        if (execution?.signal?.aborted) throw new Error("Cancelled.");
        const output = await Promise.race([(async () => {
          const token = await options.x.bearerToken(controller.signal);
          if (controller.signal.aborted || !/^[\x21-\x7e]{8,4096}$/.test(token)) throw new Error("Unavailable.");
          const endpoint = `https://api.x.com/2/tweets/search/recent?query=${encodeURIComponent(record.query as string)}&max_results=${record.limit ?? 10}&tweet.fields=created_at,author_id`;
          const response = await safeHttpsRequest(endpoint, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } }, controller.signal, options);
          if (response.status !== 200 || !/\bapplication\/json\b/i.test(response.contentType)) throw new Error("Unavailable.");
          const parsed: unknown = JSON.parse(response.body);
          const obj = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
          if (!Array.isArray(obj.data)) throw new Error("Unavailable.");
          const results = obj.data.slice(0, Number(record.limit ?? 10)).flatMap((item: unknown) => {
            if (!item || typeof item !== "object") return [];
            const tweet = item as Record<string, unknown>;
            if (typeof tweet.id !== "string" || !/^\d{1,30}$/.test(tweet.id) || typeof tweet.text !== "string") return [];
            const url = `https://x.com/i/web/status/${tweet.id}`;
            publicHttpsUrl(url);
            if (url.includes(token)) return [];
            return [{ url, text: sanitize(tweet.text.replaceAll(token, "[redacted]"), 1000),
              ...(typeof tweet.created_at === "string" ? { createdAt: sanitize(tweet.created_at.replaceAll(token, "[redacted]"), 40) } : {}) }];
          });
          const json = JSON.stringify({ provider: "x", results });
          if (Buffer.byteLength(json) > 24_000) throw new Error("Output too large.");
          return { ok: true, output: json };
        })(), new Promise<never>((_, reject) => {
          const abort = (): void => reject(new Error("Cancelled."));
          controller.signal.addEventListener("abort", abort, { once: true });
          if (controller.signal.aborted) abort();
        })]);
        return output;
      } catch { return { ok: false, output: "X search failed, cancelled, or timed out." }; }
      finally { clearTimeout(timer); execution?.signal?.removeEventListener("abort", cancel); controller.abort(); }
    },
  }];
}
