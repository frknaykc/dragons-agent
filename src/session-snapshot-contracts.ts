/** Browser-safe data contracts only. Validation does not authenticate pins, read files,
 * register IPC, publish sessions, or grant model/tool authority. */
export const SESSION_SNAPSHOT_MAX_REQUEST_BYTES = 4096;
export const SESSION_SNAPSHOT_MAX_RESULT_BYTES = 131_072;
export const SESSION_SNAPSHOT_MAX_SOURCE_BYTES = 1_048_576;
export const SESSION_SNAPSHOT_MAX_MESSAGES = 40;
export const SESSION_SNAPSHOT_MAX_MESSAGE_CHARS = 4000;
export const SESSION_SNAPSHOT_MAX_HISTORY_CHARS = 12_000;
export const SESSION_SNAPSHOT_MAX_HISTORY_BYTES = 32_768;
export const SESSION_SNAPSHOT_CONTEXT_BUDGET_CHARS = 16_000;
export const SESSION_SNAPSHOT_PIN_TTL_MS = 120_000;
export const SESSION_SNAPSHOT_MAX_PENDING_PINS = 8;
/** Ordinary failures mean no target publication is known to have happened.
 * COMMIT_UNKNOWN is a separate outcome with a host-allocated target identifier. */
export const SESSION_SNAPSHOT_ERROR_CODES = [
  "INVALID_REQUEST", "CONFIRMATION_REQUIRED", "NOT_FOUND", "UNAVAILABLE", "CONFLICT",
  "EXPIRED", "PIN_UNAVAILABLE", "STALE_SESSION", "BUSY", "INVALID_SOURCE", "LINKED_SOURCE",
  "OVERSIZED_SOURCE", "SELECTION_UNAVAILABLE", "CAPACITY", "IO_ERROR", "CANCELLED", "CLOSED",
] as const;
export type SessionSnapshotErrorCode = typeof SESSION_SNAPSHOT_ERROR_CODES[number];
export class SessionSnapshotContractError extends Error {
  constructor(readonly code: SessionSnapshotErrorCode = "INVALID_REQUEST") {
    super(`Session snapshot request failed (${code}).`);
    this.name = "SessionSnapshotContractError";
  }
}
export const SESSION_SNAPSHOT_WARNINGS = [
  "historical_snapshot", "source_unchanged", "omitted_authority", "inert_references",
] as const;
export type SessionSnapshotSelection = { provider: string; model: string };
/** Process-local opaque generation/snapshot IDs; digests are comparison data, not capabilities. */
export type SessionSnapshotPin = { generation: string; snapshot: string; sourceDigest: string; bindingDigest: string };
export type SessionSnapshotRequest =
  | { action: "preview"; sourceId: string; selection: SessionSnapshotSelection | null }
  | { action: "fork"; sourceId: string; expected: SessionSnapshotPin; selection: SessionSnapshotSelection; confirmed: true };
/** sessionId is the expected attached session (null for sessionless), NOT the source. */
export type DesktopSessionSnapshotCommand = { type: "session_snapshot"; sessionId: string | null; content: string };
/** Proposed optional persisted snapshotHistory schema. Not yet integrated with session-store/runtime.
 * Store bodies here once, not also in fresh messages; never interpret this as run proof. */
export type SessionSnapshotHistory = {
  version: 1; sourceId: string; sourceDigest: string; capturedAt: string; sourceUpdatedAt: string | null;
  messages: { role: "user" | "assistant"; content: string }[];
  omittedMessages: number; truncatedMessages: number; omittedTextBytes: number; contextBudgetChars: 16000;
};
export type SessionSnapshotPresentation = { title: string; tags: string[] };
export type SessionSnapshotPreview = {
  pin: SessionSnapshotPin; expiresAt: string; selection: SessionSnapshotSelection;
  history: SessionSnapshotHistory; presentation: SessionSnapshotPresentation;
  warnings: (typeof SESSION_SNAPSHOT_WARNINGS)[number][];
};
export type SessionSnapshotResult =
  | { ok: false; action: SessionSnapshotRequest["action"]; sourceId: string; code: SessionSnapshotErrorCode }
  | { ok: false; action: "fork"; sourceId: string; code: "COMMIT_UNKNOWN"; targetId: string }
  | { ok: true; action: "preview"; sourceId: string; preview: SessionSnapshotPreview }
  | { ok: true; action: "fork"; sourceId: string; expected: SessionSnapshotPin; committed: true;
      target: { id: string; selection: SessionSnapshotSelection; createdAt: string };
      sourcePreserved: true; runStarted: false; durability: "confirmed" | "unconfirmed" };

const encoder = new TextEncoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIGEST = /^[0-9a-f]{64}$/;
function fail(code: SessionSnapshotErrorCode = "INVALID_REQUEST"): never { throw new SessionSnapshotContractError(code); }
function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail();
  const keys = Reflect.ownKeys(value);
  if (keys.length > 16) fail();
  const copy: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    if (typeof key !== "string") fail();
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !("value" in descriptor)) fail();
    copy[key] = descriptor.value;
  }
  return copy;
}
function exact(data: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(data).length !== keys.length || keys.some(key => !Object.hasOwn(data, key))) fail();
}
function literal<T extends string>(value: unknown, choices: readonly T[]): T {
  if (typeof value !== "string" || !choices.includes(value as T)) fail();
  return value as T;
}
function token(value: unknown, pattern: RegExp, max: number): string {
  if (typeof value !== "string" || value.length > max || !pattern.test(value)) fail();
  return value;
}
function integer(value: unknown, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) fail();
  return value;
}
function text(value: unknown, max: number, multiline = false): string {
  if (typeof value !== "string" || value.length > max) fail();
  // Unicode mode matches lone surrogates but not valid surrogate pairs.
  if (multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\uD800-\uDFFF\u202a-\u202e\u2066-\u2069]/u.test(value)
    : /[\p{C}]/u.test(value)) fail();
  return value;
}
function bounded<T>(value: T, max: number): T {
  // Never serialize caller objects, accessors or custom toJSON implementations.
  if (encoder.encode(JSON.stringify(value)).length > max) fail();
  return value;
}
function array<T>(value: unknown, max: number, parse: (entry: unknown) => T): T[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > max
    || Reflect.ownKeys(value).length !== value.length + 1) fail();
  const result: T[] = [];
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor?.enumerable || !("value" in descriptor)) fail();
    result.push(parse(descriptor.value));
  }
  return result;
}
function timestamp(value: unknown): string {
  const result = token(value, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, 24);
  const date = new Date(result);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== result) fail();
  return result;
}
function selection(value: unknown): SessionSnapshotSelection {
  const data = object(value); exact(data, ["provider", "model"]);
  const provider = token(data.provider, /^[a-z][a-z0-9-]{0,63}$/, 64);
  const model = text(data.model, 256);
  if (!model || model.trim() !== model) fail();
  return { provider, model };
}
function sameSelection(a: SessionSnapshotSelection, b: SessionSnapshotSelection): boolean {
  return a.provider === b.provider && a.model === b.model;
}
function pin(value: unknown): SessionSnapshotPin {
  const data = object(value); exact(data, ["generation", "snapshot", "sourceDigest", "bindingDigest"]);
  return { generation: token(data.generation, UUID, 36), snapshot: token(data.snapshot, UUID, 36),
    sourceDigest: token(data.sourceDigest, DIGEST, 64), bindingDigest: token(data.bindingDigest, DIGEST, 64) };
}
function samePin(a: SessionSnapshotPin, b: SessionSnapshotPin): boolean {
  return a.generation === b.generation && a.snapshot === b.snapshot
    && a.sourceDigest === b.sourceDigest && a.bindingDigest === b.bindingDigest;
}
export function validateSessionSnapshotRequest(value: unknown): SessionSnapshotRequest {
  const data = object(value);
  const action = literal(data.action, ["preview", "fork"]);
  const sourceId = token(data.sourceId, UUID, 36);
  if (action === "preview") {
    exact(data, ["action", "sourceId", "selection"]);
    return bounded({ action, sourceId, selection: data.selection === null ? null : selection(data.selection) }, SESSION_SNAPSHOT_MAX_REQUEST_BYTES);
  }
  exact(data, ["action", "sourceId", "expected", "selection", "confirmed"]);
  if (data.confirmed !== true) fail("CONFIRMATION_REQUIRED");
  return bounded({ action, sourceId, expected: pin(data.expected), selection: selection(data.selection), confirmed: true }, SESSION_SNAPSHOT_MAX_REQUEST_BYTES);
}
export function validateDesktopSessionSnapshotCommand(value: unknown): DesktopSessionSnapshotCommand {
  const data = object(value); exact(data, ["type", "sessionId", "content"]);
  literal(data.type, ["session_snapshot"]);
  const sessionId = data.sessionId === null ? null : token(data.sessionId, UUID, 36);
  if (typeof data.content !== "string" || data.content.length > SESSION_SNAPSHOT_MAX_REQUEST_BYTES
    || encoder.encode(data.content).length > SESSION_SNAPSHOT_MAX_REQUEST_BYTES) fail();
  let decoded: unknown;
  try { decoded = JSON.parse(data.content) as unknown; } catch { fail(); }
  validateSessionSnapshotRequest(decoded);
  return { type: "session_snapshot", sessionId, content: data.content };
}
export function validateSessionSnapshotHistory(value: unknown): SessionSnapshotHistory {
  const data = object(value);
  exact(data, ["version", "sourceId", "sourceDigest", "capturedAt", "sourceUpdatedAt", "messages",
    "omittedMessages", "truncatedMessages", "omittedTextBytes", "contextBudgetChars"]);
  if (data.version !== 1 || data.contextBudgetChars !== SESSION_SNAPSHOT_CONTEXT_BUDGET_CHARS) fail();
  const capturedAt = timestamp(data.capturedAt);
  const sourceUpdatedAt = data.sourceUpdatedAt === null ? null : timestamp(data.sourceUpdatedAt);
  if (sourceUpdatedAt !== null && sourceUpdatedAt > capturedAt) fail();
  let chars = 0; let bytes = 0;
  const messages = array(data.messages, SESSION_SNAPSHOT_MAX_MESSAGES, value => {
    const row = object(value); exact(row, ["role", "content"]);
    const role = literal(row.role, ["user", "assistant"]);
    const content = text(row.content, SESSION_SNAPSHOT_MAX_MESSAGE_CHARS, true);
    chars += content.length; bytes += encoder.encode(content).length;
    if (chars > SESSION_SNAPSHOT_MAX_HISTORY_CHARS || bytes > SESSION_SNAPSHOT_MAX_HISTORY_BYTES) fail();
    return { role, content };
  });
  const omittedMessages = integer(data.omittedMessages, SESSION_SNAPSHOT_MAX_SOURCE_BYTES);
  const truncatedMessages = integer(data.truncatedMessages, messages.length);
  const omittedTextBytes = integer(data.omittedTextBytes, SESSION_SNAPSHOT_MAX_SOURCE_BYTES);
  if (truncatedMessages > 0 && omittedTextBytes === 0) fail();
  return bounded({ version: 1, sourceId: token(data.sourceId, UUID, 36), sourceDigest: token(data.sourceDigest, DIGEST, 64),
    capturedAt, sourceUpdatedAt, messages, omittedMessages, truncatedMessages, omittedTextBytes,
    contextBudgetChars: SESSION_SNAPSHOT_CONTEXT_BUDGET_CHARS }, SESSION_SNAPSHOT_MAX_RESULT_BYTES);
}
function presentation(value: unknown): SessionSnapshotPresentation {
  const data = object(value); exact(data, ["title", "tags"]);
  const title = text(data.title, 100);
  const tags = array(data.tags, 8, value => token(value, /^[\p{L}\p{N}_-]{1,24}$/u, 48));
  if (new Set(tags).size !== tags.length) fail();
  return { title, tags };
}
function preview(value: unknown, sourceId: string, requested: SessionSnapshotSelection | null): SessionSnapshotPreview {
  const data = object(value); exact(data, ["pin", "expiresAt", "selection", "history", "presentation", "warnings"]);
  const expected = pin(data.pin);
  const history = validateSessionSnapshotHistory(data.history);
  const selected = selection(data.selection);
  if (history.sourceId !== sourceId || history.sourceDigest !== expected.sourceDigest
    || (requested !== null && !sameSelection(selected, requested))) fail();
  const expiresAt = timestamp(data.expiresAt);
  const ttl = Date.parse(expiresAt) - Date.parse(history.capturedAt);
  if (ttl <= 0 || ttl > SESSION_SNAPSHOT_PIN_TTL_MS) fail();
  const warnings = array(data.warnings, SESSION_SNAPSHOT_WARNINGS.length, value => literal(value, SESSION_SNAPSHOT_WARNINGS));
  if (warnings.length !== SESSION_SNAPSHOT_WARNINGS.length || warnings.some((warning, i) => warning !== SESSION_SNAPSHOT_WARNINGS[i])) fail();
  return { pin: expected, expiresAt, selection: selected, history, presentation: presentation(data.presentation), warnings };
}
export function validateSessionSnapshotResult(value: unknown, request: unknown): SessionSnapshotResult {
  const admitted = validateSessionSnapshotRequest(request);
  const data = object(value);
  const action = literal(data.action, ["preview", "fork"]);
  const sourceId = token(data.sourceId, UUID, 36);
  if (action !== admitted.action || sourceId !== admitted.sourceId) fail();
  if (data.ok === false) {
    if (data.code === "COMMIT_UNKNOWN") {
      exact(data, ["ok", "action", "sourceId", "code", "targetId"]);
      if (action !== "fork") fail();
      const targetId = token(data.targetId, UUID, 36);
      if (targetId === sourceId) fail();
      return { ok: false, action, sourceId, code: "COMMIT_UNKNOWN", targetId };
    }
    exact(data, ["ok", "action", "sourceId", "code"]);
    return { ok: false, action, sourceId, code: literal(data.code, SESSION_SNAPSHOT_ERROR_CODES) };
  }
  if (data.ok !== true) fail();
  if (action === "preview" && admitted.action === "preview") {
    exact(data, ["ok", "action", "sourceId", "preview"]);
    return bounded({ ok: true, action, sourceId, preview: preview(data.preview, sourceId, admitted.selection) }, SESSION_SNAPSHOT_MAX_RESULT_BYTES);
  }
  if (admitted.action !== "fork") fail();
  exact(data, ["ok", "action", "sourceId", "expected", "committed", "target", "sourcePreserved", "runStarted", "durability"]);
  if (data.committed !== true || data.sourcePreserved !== true || data.runStarted !== false) fail();
  const expected = pin(data.expected);
  if (!samePin(expected, admitted.expected)) fail();
  const target = object(data.target); exact(target, ["id", "selection", "createdAt"]);
  const id = token(target.id, UUID, 36);
  const selected = selection(target.selection);
  if (id === sourceId || !sameSelection(selected, admitted.selection)) fail();
  return bounded({ ok: true, action: "fork", sourceId, expected, committed: true,
    target: { id, selection: selected, createdAt: timestamp(target.createdAt) }, sourcePreserved: true, runStarted: false,
    durability: literal(data.durability, ["confirmed", "unconfirmed"]) }, SESSION_SNAPSHOT_MAX_RESULT_BYTES);
}
