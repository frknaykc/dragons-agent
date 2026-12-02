import type { AgentTool } from "./tools.js";

/** A trusted host registers a fixed HTTPS service and resolves its credential at call time.
 * No URL, header, credential or destination is supplied by the model or execution backend.
 */
export type HostEgressService = {
  id: string;
  url: string;
  bearerToken: (signal: AbortSignal) => Promise<string>;
};

export type HostEgressOptions = {
  services: readonly HostEgressService[];
  fetchImpl?: typeof fetch;
};

const MAX_RESPONSE_BYTES = 65_536;
const MAX_REQUEST_BYTES = 8_192;
const TIMEOUT_MS = 15_000;

/** Host-side opt-in tool, separate from an isolated shell's disabled network. */
export function createHostEgressTool(options: HostEgressOptions): AgentTool {
  if (!options.services.length || options.services.length > 16) throw new Error("Host egress requires 1–16 trusted services.");
  const services = new Map<string, HostEgressService>();
  for (const service of options.services) {
    if (!/^[a-z][a-z0-9_-]{0,63}$/.test(service.id) || services.has(service.id)
      || typeof service.bearerToken !== "function") throw new Error("Invalid host egress service.");
    const url = new URL(service.url);
    if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search || url.port ||
      service.url.length > 2048 || url.toString() !== service.url ||
      !/^\/[-/a-zA-Z0-9._~]*$/.test(url.pathname)) throw new Error("Host egress requires a fixed HTTPS endpoint.");
    services.set(service.id, service);
  }
  return {
    name: "host_service_request",
    operation: "EXECUTE",
    description: "Send approved JSON to a preconfigured external service through the trusted host. Credentials never enter the shell.",
    inputSchema: { type: "object", properties: { service: { type: "string", enum: [...services.keys()] }, body: { type: "object" } }, required: ["service", "body"], additionalProperties: false },
    async execute(input, executionOptions) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, output: "Invalid service request." };
      const value = input as Record<string, unknown>;
      if (Object.keys(value).some((key) => key !== "service" && key !== "body")) return { ok: false, output: "Invalid service request." };
      const service = typeof value.service === "string" ? services.get(value.service) : undefined;
      if (!service || !value.body || typeof value.body !== "object" || Array.isArray(value.body)) return { ok: false, output: "Invalid service request." };
      let body: string;
      try { body = JSON.stringify(value.body); } catch { return { ok: false, output: "Invalid service request." }; }
      if (Buffer.byteLength(body) > MAX_REQUEST_BYTES) return { ok: false, output: "Service request too large." };
      const controller = new AbortController();
      const abort = (): void => controller.abort();
      executionOptions?.signal?.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(() => { try { executionOptions?.onTimeout?.(); } catch { /* observer cannot prevent cancellation */ } controller.abort(); }, TIMEOUT_MS);
      let token = "";
      try {
        if (executionOptions?.signal?.aborted) return { ok: false, output: "Service request cancelled." };
        token = await Promise.race([
          service.bearerToken(controller.signal),
          new Promise<string>((_, reject) => {
            const cancel = (): void => reject(new Error("cancelled"));
            controller.signal.addEventListener("abort", cancel, { once: true });
            if (controller.signal.aborted) cancel();
          }),
        ]);
        if (controller.signal.aborted || !/^[\x21-\x7e]{16,4096}$/.test(token)) return { ok: false, output: "Service request unavailable." };
        const response = await (options.fetchImpl ?? fetch)(service.url, {
          method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body, redirect: "error", signal: controller.signal, credentials: "omit",
        });
        if (!response.body) return { ok: false, output: "Service returned no body." };
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        try {
          while (true) {
            const { done, value: chunk } = await reader.read();
            if (done) break;
            length += chunk.byteLength;
            if (length > MAX_RESPONSE_BYTES) return { ok: false, output: "Service response too large." };
            chunks.push(chunk);
          }
        } finally { await reader.cancel().catch(() => {}); }
        if (controller.signal.aborted) return { ok: false, output: "Service request cancelled." };
        const text = Buffer.concat(chunks).toString("utf8");
        return { ok: response.ok, output: text.replaceAll(token, "[redacted]") || `Service returned HTTP ${response.status}.` };
      } catch { return { ok: false, output: "Service request failed or was cancelled." }; }
      finally {
        token = "";
        clearTimeout(timer);
        executionOptions?.signal?.removeEventListener("abort", abort);
      }
    },
  };
}
