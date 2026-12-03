
/** Safe, in-process evidence only; compatibilityKind and legacy retry heuristics
 * are diagnostic contracts, NOT permission to replay a request or change providers.
 * Even pre-stream HTTP failures require caller policy/continuation checks.
 */
export type ProviderRequestFailure = Readonly<{
  phase: "pre-stream" | "stream-started";
  source: "http" | "unknown";
  httpRetryable: boolean;
  status?: number;
  retryAfterMilliseconds?: number;
}>;

const requestFailures = new WeakMap<object, ProviderRequestFailure>();

export function getProviderRequestFailure(error: unknown): ProviderRequestFailure | undefined {
  return error !== null && typeof error === "object" ? requestFailures.get(error) : undefined;
}

export function copyProviderRequestFailure<T>(from: unknown, to: T): T {
  const failure = getProviderRequestFailure(from);
  if (failure && to !== null && typeof to === "object") requestFailures.set(to, failure);
  return to;
}

/** One instance per respond call. Mark acquisition, not first text/tool delta. */
export class ProviderRequestFailureBoundary {
  private started = false;
  private http?: { status: number; retryAfterMilliseconds?: number };

  beginAttempt(): void { this.http = undefined; }

  // Call only with a fetch Response or a verified SDK APIError, never duck-typed errors.
  httpFailure(status: number | undefined, retryAfter: string | null | undefined): void {
    if (status === undefined || !Number.isInteger(status) || status < 400 || status > 599) return;
    // Only bounded delta-seconds are accepted. Dates/untrusted free-form strings
    // are deliberately omitted rather than guessed or retained.
    const seconds = typeof retryAfter === "string" && /^\d{1,5}$/.test(retryAfter) ? Number(retryAfter) : undefined;
    this.http = { status, ...(seconds !== undefined && seconds <= 86400 ? { retryAfterMilliseconds: seconds * 1000 } : {}) };
  }

  streamStarted(): void { this.started = true; this.http = undefined; }

  finish<T>(error: T, cancelled = false): T {
    if (error !== null && typeof error === "object") {
      const inherited = getProviderRequestFailure(error);
      const started = this.started || inherited?.phase === "stream-started";
      const http = started || cancelled || isAbortError(error) ? undefined : this.http;
      requestFailures.set(error, Object.freeze({
        phase: started ? "stream-started" : "pre-stream",
        source: http ? "http" : "unknown",
        httpRetryable: Boolean(http && (http.status === 408 || http.status === 409 || http.status === 425 || http.status === 429 || http.status >= 500)),
        ...http,
      }));
    }
    return error;
  }
}

export type ProviderCompatibilityKind =
  | "authentication"
  | "entitlement"
  | "model_unavailable"
  | "rate_limit"
  | "transient"
  | "malformed_response"
  | "protocol_drift"
  | "tool_unsupported"
  | "first_party_identity"
  | "cancelled"
  | "invalid_request";

export type ProviderDiagnosticKind = Exclude<ProviderCompatibilityKind, "cancelled" | "invalid_request">;

const PROVIDER_LABELS: Record<string, string> = {
  openai: "OpenAI Platform",
  chatgpt: "ChatGPT Subscription",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
  openrouter: "OpenRouter",
  local: "Local Model",
};

export class ProviderCompatibilityError extends Error {
  readonly compatibilityKind: ProviderCompatibilityKind;
  readonly status?: number;

  constructor(provider: string, kind: ProviderCompatibilityKind, status?: number) {
    super(providerCompatibilityMessage(provider, kind, status));
    this.name = "ProviderCompatibilityError";
    this.compatibilityKind = kind;
    this.status = status;
  }
}

function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? "Provider";
}

export function providerCompatibilityMessage(provider: string, kind: ProviderCompatibilityKind, status?: number): string {
  const label = providerLabel(provider);
  const suffix = status === undefined ? "" : ` (HTTP ${status})`;
  if (kind === "authentication") return provider === "chatgpt"
    ? `${label} authentication failed. Sign in again with /login chatgpt in Dragons or run dragons auth login --provider chatgpt in a terminal.${suffix}`
    : `${label} authentication failed. Verify the configured API key.${suffix}`;
  if (kind === "entitlement") return `${label} account or workspace is not entitled to this request. Review the selected account and model.${suffix}`;
  if (kind === "model_unavailable") return `${label} model is unavailable or not entitled. Select a supported configured model and try again.${suffix}`;
  if (kind === "rate_limit") return `${label} rate limit reached. Wait before retrying.${suffix}`;
  if (kind === "transient") return `${label} service is temporarily unavailable. Try again later.${suffix}`;
  if (kind === "malformed_response") return `${label} returned a malformed response. No tool was executed.`;
  if (kind === "protocol_drift") return `${label} response is incompatible with this Dragons adapter. No tool was executed.`;
  if (kind === "tool_unsupported") return `${label} selected model does not support tool calls. Select a tool-capable model and try again.${suffix}`;
  if (kind === "first_party_identity") return `${label} requires a first-party client identity that Dragons will not impersonate.${suffix}`;
  if (kind === "cancelled") return `${label} request was cancelled.`;
  return `${label} rejected the request. Review the request and configured model.${suffix}`;
}

export function providerCompatibilityError(provider: string, kind: ProviderCompatibilityKind, status?: number): ProviderCompatibilityError {
  return new ProviderCompatibilityError(provider, kind, status);
}

/** Inspect short provider error metadata locally but never surface its contents. */
export function classifyProviderHttpFailure(status: number, body = ""): ProviderCompatibilityKind {
  const normalized = body.toLowerCase();
  if (status === 401) return "authentication";
  if (status === 429) return "rate_limit";
  if (status === 408 || status === 409 || status === 425 || status >= 500) return "transient";
  if (status === 403 && /(model|entitl|workspace|account|plan|subscription)/.test(normalized)) return "entitlement";
  if (status === 404 || ((status === 400 || status === 403) && /(model|unsupported_model|not.?found|unavailable)/.test(normalized))) return "model_unavailable";
  if (status === 403) return "authentication";
  return "invalid_request";
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return candidate.name === "AbortError" || candidate.code === "ABORT_ERR";
}
