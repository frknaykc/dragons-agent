import { createHash } from "node:crypto";
import { DRAGONS_VERSION } from "../version.js";
import type { ChatGPTAuthService, CodexCredentials } from "./codex-auth.js";

import { isCatalogueModelId, MAX_CATALOGUE_MODELS } from "./model-catalogue.js";
import type { DiscoveredModel, DiscoverModels, ModelDiscoverySnapshot } from "./model-discovery.js";
import { REASONING_LEVELS, type ReasoningLevel } from "./reasoning.js";

// Catalogues include model instructions that we discard after parsing. Bound the
// wire payload separately from the much smaller metadata retained in the cache.
const MAX_BYTES = 2 * 1024 * 1024;
// Backend model filtering uses Codex client compatibility, not our package version.
// Pin deliberately; never fetch a moving latest version at runtime or impersonate
// Codex in User-Agent/originator. Reviewed against openai/codex rust-v0.164.0.
const CODEX_MODELS_CLIENT_VERSION = "0.164.0";
export const CODEX_RESPONSES_BASE_URL = "https://chatgpt.com/backend-api/codex";
const TTL_MS = 5 * 60_000;
const unavailable = (): Error => new Error("ChatGPT model discovery unavailable. Sign in with dragons auth login --provider chatgpt, then Refresh.");

/** Token rotation deliberately invalidates metadata; no credentials are retained in the cache. */
export function codexModelScope(credentials: CodexCredentials): string {
  return createHash("sha256").update(JSON.stringify([credentials.accountId ?? null, credentials.accessToken])).digest("hex");
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseModels(value: unknown): readonly DiscoveredModel[] {
  if (!record(value) || !Array.isArray(value.models) || value.models.length > MAX_CATALOGUE_MODELS) throw unavailable();
  const seen = new Set<string>();
  const models = value.models.map((entry: unknown, index: number) => {
    if (!record(entry) || !isCatalogueModelId(entry.slug) || seen.has(entry.slug)
      || typeof entry.display_name !== "string" || entry.display_name.length > 128
      || !Array.isArray(entry.supported_reasoning_levels) || entry.supported_reasoning_levels.length > 32) throw unavailable();
    seen.add(entry.slug);
    const levels: ReasoningLevel[] = [];
    for (const option of entry.supported_reasoning_levels) {
      if (!record(option) || typeof option.effort !== "string") throw unavailable();
      // A newer server value is not automatically a supported Dragons wire value.
      if (REASONING_LEVELS.includes(option.effort as ReasoningLevel) && !levels.includes(option.effort as ReasoningLevel)) levels.push(option.effort as ReasoningLevel);
    }
    const model: DiscoveredModel = Object.freeze({ id: entry.slug,
      label: entry.display_name.replace(/[^\x20-\x7e]/g, " "), visible: entry.visibility === "list",
      reasoning: Object.freeze(levels) });
    return { model, priority: Number.isSafeInteger(entry.priority) ? entry.priority as number : index };
  });
  return Object.freeze(models.sort((a, b) => a.priority - b.priority).map(({ model }) => model));
}

/** Also bounds injected transports/credential stores that do not honour AbortSignal. */
async function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let onAbort: () => void = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new Error("Model discovery cancelled or timed out."));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try { return await Promise.race([operation, aborted]); }
  finally { signal.removeEventListener("abort", onAbort); }
}

async function readModels(response: Response, signal: AbortSignal): Promise<readonly DiscoveredModel[]> {
  const length = Number(response.headers.get("content-length"));
  if (length > MAX_BYTES || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw unavailable();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await abortable(reader.read(), signal);
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_BYTES) throw unavailable();
      chunks.push(chunk.value);
    }
    return parseModels(JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown);
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** One metadata cache per profile-bound registry; no disk writes, browser access or login prompts.
 * Experimental Codex GET /models?client_version=... protocol, not the OpenAI API catalogue.
 * Source: openai/codex codex-rs/codex-api/src/endpoint/models.rs and protocol/src/openai_models.rs.
 */
export function createCodexModelDiscovery(credentials: ChatGPTAuthService["credentials"], options: {
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeoutMilliseconds?: number;
} = {}): DiscoverModels {
  const fetchImpl = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const now = options.now ?? Date.now;
  let cache: ModelDiscoverySnapshot | undefined;
  let generation = 0;
  return async ({ signal: callerSignal, refresh = false } = {}) => {
    const generationAtStart = ++generation;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMilliseconds ?? 10_000);
    const signal = callerSignal ? AbortSignal.any([callerSignal, controller.signal]) : controller.signal;
    const active = (): void => {
      signal.throwIfAborted();
      if (generationAtStart !== generation) throw unavailable();
    };
    const loadCredentials = async (): Promise<CodexCredentials> => {
      try { return await abortable(credentials.getValidCredentials(), signal); }
      catch {
        if (generationAtStart === generation) cache = undefined;
        throw unavailable();
      }
    };
    try {
      active();
      const auth = await loadCredentials();
      active();
      const scope = codexModelScope(auth);
      if (cache?.scope !== scope) cache = undefined;
      const checkScope = async (): Promise<void> => {
        const current = await loadCredentials();
        active();
        if (codexModelScope(current) !== scope) { cache = undefined; throw unavailable(); }
      };
      if (!refresh && cache && cache.source !== "stale" && now() - Date.parse(cache.fetchedAt) < TTL_MS) return { ...cache, source: "cache" };
      let rejectCache = false;
      try {
        const headers: Record<string, string> = { Authorization: `Bearer ${auth.accessToken}`, Accept: "application/json",
          "User-Agent": `DragonsAgent/${DRAGONS_VERSION} (ChatGPT Subscription Experimental)`, originator: "dragons-agent" };
        if (auth.accountId) headers["ChatGPT-Account-ID"] = auth.accountId;
        const response = await abortable(fetchImpl(`${CODEX_RESPONSES_BASE_URL}/models?client_version=${CODEX_MODELS_CLIENT_VERSION}`, {
          method: "GET", headers, redirect: "error", signal,
        }).then((response) => {
          if (signal.aborted || generationAtStart !== generation) {
            void response.body?.cancel().catch(() => {});
            throw unavailable();
          }
          return response;
        }), signal);
        active();
        if (!response.ok) {
          rejectCache = response.status === 401 || response.status === 403;
          void response.body?.cancel().catch(() => {});
          throw unavailable();
        }
        const models = await readModels(response, signal);
        await checkScope();
        cache = Object.freeze({ models, scope, fetchedAt: new Date(now()).toISOString(), source: "live" });
        return cache;
      } catch {
        // Never recover cancelled, superseded, signed-out or changed-account requests from cache.
        active();
        if (rejectCache) { cache = undefined; throw unavailable(); }
        await checkScope();
        if (cache?.scope === scope) {
          cache = Object.freeze({ ...cache, source: "stale" });
          return cache;
        }
        throw unavailable();
      }
    } catch {
      throw unavailable(); // No server body, transport error, token or account ID reaches callers.
    } finally { clearTimeout(timer); }
  };
}
