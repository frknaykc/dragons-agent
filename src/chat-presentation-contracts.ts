/** Browser-safe contracts only. Validation grants no ownership, execution or publication
 * authority. The prefix command is deliberately NOT registered by this module. */
export const CHAT_PREFIX_MAX_REQUEST_BYTES = 4096;
export const CHAT_PREFIX_MAX_RESULT_BYTES = 4096;
export const CHAT_OPERATION_MAX_BYTES = 8192;
export const CHAT_OPERATION_MAX_FILES = 8;
export const CHAT_OPERATION_MAX_HUNKS = 16;
export const CHAT_OPERATION_MAX_ROWS = 200;
export const CHAT_OPERATION_MAX_TEXT_CHARS = 8000;
export const CHAT_OPERATION_MAX_RETAINED = 60;
export const CHAT_OPERATION_MAX_RETAINED_BYTES = 131_072;

export class ChatPresentationContractError extends Error {
  constructor() { super("Invalid chat presentation contract."); this.name = "ChatPresentationContractError"; }
}
const encoder = new TextEncoder();
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const DIGEST = /^[0-9a-f]{64}$/;
function fail(): never { throw new ChatPresentationContractError(); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail();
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
function exact(data: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): void {
  if (required.some(key => !Object.hasOwn(data, key)) || Object.keys(data).some(key => !required.includes(key) && !optional.includes(key))) fail();
}
function literal<T extends string>(value: unknown, choices: readonly T[]): T {
  if (typeof value !== "string" || !choices.includes(value as T)) fail();
  return value as T;
}
function token(value: unknown, pattern = UUID, max = 36): string {
  if (typeof value !== "string" || value.length > max || !pattern.test(value)) fail();
  return value;
}
function integer(value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) fail();
  return value;
}
function bool(value: unknown): boolean { if (typeof value !== "boolean") fail(); return value; }
function text(value: unknown, max: number, tab = false): string {
  if (typeof value !== "string" || value.length > max
    || (tab ? /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\uD800-\uDFFF\u202a-\u202e\u2066-\u2069]/u : /[\p{C}]/u).test(value)) fail();
  return value;
}
function timestamp(value: unknown): string {
  const result = token(value, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, 24);
  const date = new Date(result);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== result) fail();
  return result;
}
function bounded<T>(value: T, bytes: number): T {
  if (encoder.encode(JSON.stringify(value)).length > bytes) fail();
  return value;
}
function array<T>(value: unknown, max: number, parse: (value: unknown) => T): T[] {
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

/** Optional persisted fields: no read-time migration, no derived timestamp. */
export type SessionMessageMetadata = { id?: string; timeProvenance?: "host_submission" | "host_completion" };
export function validateSessionMessageMetadata(value: unknown, role: "user" | "assistant", createdAt: string): SessionMessageMetadata {
  literal(role, ["user", "assistant"]);
  const data = object(value); exact(data, [], ["id", "timeProvenance"]);
  const result: SessionMessageMetadata = {};
  if (Object.hasOwn(data, "id")) result.id = token(data.id);
  if (Object.hasOwn(data, "timeProvenance")) {
    result.timeProvenance = literal<"host_submission" | "host_completion">(data.timeProvenance, role === "user" ? ["host_submission"] : ["host_completion"]);
    timestamp(createdAt);
  }
  return result;
}
export type ChatMessageTime = { at: string; provenance: "host_submission" | "host_completion" | "legacy_completion" };
export type ChatPrefixPreview = { omittedMessages: number; truncatedMessages: number; omittedTextBytes: number; importedHistoryExcluded: boolean };
export function validateChatPrefixPreview(value: unknown): ChatPrefixPreview {
  const data = object(value); exact(data, ["omittedMessages", "truncatedMessages", "omittedTextBytes", "importedHistoryExcluded"]);
  return { omittedMessages: integer(data.omittedMessages), truncatedMessages: integer(data.truncatedMessages),
    omittedTextBytes: integer(data.omittedTextBytes), importedHistoryExcluded: bool(data.importedHistoryExcluded) };
}
export type ChatMessageBoundary = { kind: "message"; messageId: string } | { kind: "legacy"; locator: string };
export function validateChatMessageBoundary(value: unknown): ChatMessageBoundary {
  const data = object(value); const kind = literal(data.kind, ["message", "legacy"]);
  if (kind === "message") { exact(data, ["kind", "messageId"]); return { kind, messageId: token(data.messageId) }; }
  exact(data, ["kind", "locator"]); return { kind, locator: token(data.locator) };
}
/** Host-issued attachment generation changes even on same-ID reattach/profile switch.
 * A legacy locator is process-local, revision-bound lookup data, never an array index. */
export type ChatSourceBinding = { sessionId: string; lifecycle: string; sourceId: string; sourceRevision: string; boundary: ChatMessageBoundary };
function binding(value: unknown): ChatSourceBinding {
  const data = object(value); exact(data, ["sessionId", "lifecycle", "sourceId", "sourceRevision", "boundary"]);
  const sessionId = token(data.sessionId); const sourceId = token(data.sourceId);
  // Message actions target only the currently attached source, not sidebar records.
  if (sourceId !== sessionId) fail();
  return { sessionId, lifecycle: token(data.lifecycle), sourceId, sourceRevision: token(data.sourceRevision, DIGEST, 64),
    boundary: validateChatMessageBoundary(data.boundary) };
}
export type ChatMessagePresentation = {
  time: ChatMessageTime | null;
  branch: { state: "available"; binding: ChatSourceBinding }
    | { state: "unavailable"; reason: "unpersisted" | "compacted" | "unavailable" };
};
export function validateChatMessagePresentation(value: unknown, role: "user" | "assistant"): ChatMessagePresentation {
  literal(role, ["user", "assistant"]);
  const data = object(value); exact(data, ["time", "branch"]);
  let time: ChatMessageTime | null = null;
  if (data.time !== null) {
    const item = object(data.time); exact(item, ["at", "provenance"]);
    time = { at: timestamp(item.at), provenance: literal(item.provenance,
      role === "user" ? ["host_submission", "legacy_completion"] : ["host_completion", "legacy_completion"]) };
  }
  const item = object(data.branch); const state = literal(item.state, ["available", "unavailable"]);
  if (state === "available") { exact(item, ["state", "binding"]); return { time, branch: { state, binding: binding(item.binding) } }; }
  exact(item, ["state", "reason"]);
  return { time, branch: { state, reason: literal(item.reason, ["unpersisted", "compacted", "unavailable"]) } };
}

export type SessionTitleProvenance = { kind: "manual" } | { kind: "auto"; generatorVersion: 1 };
export function validateSessionTitleProvenance(value: unknown): SessionTitleProvenance {
  const data = object(value); const kind = literal(data.kind, ["manual", "auto"]);
  if (kind === "manual") { exact(data, ["kind"]); return { kind }; }
  exact(data, ["kind", "generatorVersion"]); if (data.generatorVersion !== 1) fail();
  return { kind, generatorVersion: 1 };
}
/** Unknown nonempty legacy titles are manual. Empty legacy titles remain eligible. */
export function sessionTitleMode(title: string, provenance?: SessionTitleProvenance): "manual" | "auto" {
  text(title, 100);
  return provenance === undefined ? (title.length ? "manual" : "auto") : validateSessionTitleProvenance(provenance).kind;
}
export type SessionTitleChange = { mode: "manual"; title: string } | { mode: "auto" };
export function validateSessionTitleChange(value: unknown): SessionTitleChange {
  const data = object(value); const mode = literal(data.mode, ["manual", "auto"]);
  if (mode === "auto") { exact(data, ["mode"]); return { mode }; }
  exact(data, ["mode", "title"]); const title = text(data.title, 100);
  if (!title || title.trim() !== title) fail();
  return { mode, title };
}

export type ChatPrefixBranchRequest = { version: 1; requestId: string; expected: ChatSourceBinding; confirmed: true };
export type DesktopChatPrefixBranchCommand = { type: "session_branch_prefix"; sessionId: string; content: string };
export const CHAT_PREFIX_ERROR_CODES = ["INVALID_REQUEST", "BUSY", "STALE_SESSION", "STALE_SOURCE", "BOUNDARY_UNAVAILABLE",
  "UNAVAILABLE", "OVERSIZED_SOURCE", "CLOSED", "CANCELLED", "CONFLICT", "CAPACITY", "IO_ERROR"] as const;
export type ChatPrefixErrorCode = typeof CHAT_PREFIX_ERROR_CODES[number];
export type ChatPrefixBranchResult = { version: 1; requestId: string; expected: ChatSourceBinding } & (
  | { ok: false; code: ChatPrefixErrorCode }
  | { ok: false; code: "COMMIT_UNKNOWN"; targetId: string }
  | { ok: true; targetId: string; createdAt: string; sourcePreserved: true; runStarted: false;
      durability: "confirmed" | "unconfirmed"; history: { omittedMessages: number; truncatedMessages: number; omittedTextBytes: number } }
);
export function validateChatPrefixBranchRequest(value: unknown): ChatPrefixBranchRequest {
  const data = object(value); exact(data, ["version", "requestId", "expected", "confirmed"]);
  if (data.version !== 1 || data.confirmed !== true) fail();
  return bounded({ version: 1, requestId: token(data.requestId), expected: binding(data.expected), confirmed: true }, CHAT_PREFIX_MAX_REQUEST_BYTES);
}
export function validateDesktopChatPrefixBranchCommand(value: unknown): DesktopChatPrefixBranchCommand {
  const data = object(value); exact(data, ["type", "sessionId", "content"]);
  literal(data.type, ["session_branch_prefix"]); const sessionId = token(data.sessionId);
  if (typeof data.content !== "string" || data.content.length > CHAT_PREFIX_MAX_REQUEST_BYTES
    || encoder.encode(data.content).length > CHAT_PREFIX_MAX_REQUEST_BYTES) fail();
  let decoded: unknown; try { decoded = JSON.parse(data.content) as unknown; } catch { fail(); }
  const request = validateChatPrefixBranchRequest(decoded);
  if (request.expected.sessionId !== sessionId) fail();
  return { type: "session_branch_prefix", sessionId, content: data.content };
}
export function validateChatPrefixBranchResult(value: unknown, requestValue: ChatPrefixBranchRequest): ChatPrefixBranchResult {
  const request = validateChatPrefixBranchRequest(requestValue);
  const data = object(value); const expected = binding(data.expected);
  const requestId = token(data.requestId);
  if (data.version !== 1 || requestId !== request.requestId || JSON.stringify(expected) !== JSON.stringify(request.expected)) fail();
  const base = { version: 1 as const, requestId, expected };
  if (data.ok === false) {
    const code = literal(data.code, [...CHAT_PREFIX_ERROR_CODES, "COMMIT_UNKNOWN"]);
    if (code === "COMMIT_UNKNOWN") {
      exact(data, ["version", "requestId", "expected", "ok", "code", "targetId"]);
      const targetId = token(data.targetId); if (targetId === expected.sourceId) fail();
      return bounded({ ...base, ok: false, code, targetId }, CHAT_PREFIX_MAX_RESULT_BYTES);
    }
    exact(data, ["version", "requestId", "expected", "ok", "code"]);
    return bounded({ ...base, ok: false, code }, CHAT_PREFIX_MAX_RESULT_BYTES);
  }
  exact(data, ["version", "requestId", "expected", "ok", "targetId", "createdAt", "sourcePreserved", "runStarted", "durability", "history"]);
  if (data.ok !== true || data.sourcePreserved !== true || data.runStarted !== false) fail();
  const targetId = token(data.targetId); if (targetId === expected.sourceId) fail();
  const history = object(data.history); exact(history, ["omittedMessages", "truncatedMessages", "omittedTextBytes"]);
  if (integer(history.truncatedMessages, 40) > 0 && integer(history.omittedTextBytes, 1_048_576) === 0) fail();
  return bounded({ ...base, ok: true, targetId, createdAt: timestamp(data.createdAt), sourcePreserved: true, runStarted: false,
    durability: literal(data.durability, ["confirmed", "unconfirmed"]), history: {
      omittedMessages: integer(history.omittedMessages, 1_048_576), truncatedMessages: integer(history.truncatedMessages, 40),
      omittedTextBytes: integer(history.omittedTextBytes, 1_048_576),
    } }, CHAT_PREFIX_MAX_RESULT_BYTES);
}

export const CHAT_PATCH_UNAVAILABLE_REASONS = ["not_tracked", "evicted", "restart", "binary", "sensitive", "oversized", "unavailable"] as const;
export type ChatPatchUnavailableReason = typeof CHAT_PATCH_UNAVAILABLE_REASONS[number];
export type ChatDiffRow = { kind: "context" | "added" | "deleted"; text: string };
export type ChatDiffHunk = { oldStart: number; newStart: number; rows: ChatDiffRow[] };
export type ChatOperationFile = {
  /** Sanitized workspace-relative label, never a filesystem capability. */
  path: string;
  change: "added" | "modified" | "deleted" | "unchanged";
  patch: { state: "unavailable"; reason: ChatPatchUnavailableReason }
    | { state: "available"; hunks: ChatDiffHunk[]; truncated: boolean; omittedRows: number | null;
        counts?: { scope: "complete" | "displayed"; added: number; deleted: number } };
};
export type ChatOperationProjection = {
  version: 1; sessionId: string; lifecycle: string; runId: string; operationId: string;
  completion: "success" | "partial" | "failed" | "denied" | "cancelled";
  changes: { state: "unavailable"; reason: ChatPatchUnavailableReason }
    | { state: "available"; receiptId: string; files: ChatOperationFile[]; omittedFiles: number; uncertainPaths: boolean };
};
export type ChatPresentationScope = { sessionId: string; lifecycle: string };
function publicPath(value: unknown): string {
  const path = text(value, 512);
  if (!path || path.includes("\\") || path.includes(":") || path.split("/").some(part => !part || part === "." || part === "..")) fail();
  return path;
}
/** Structural validation only: the host must redact COMPLETE inputs before clipping,
 * derive receipts from actual completion, and bind the expected scope to its attachment.
 * No validator proves provenance, sanitizes secrets, reads Git or grants authority. */
export function validateChatOperationProjection(value: unknown, expected: ChatPresentationScope): ChatOperationProjection {
  const data = object(value);
  exact(data, ["version", "sessionId", "lifecycle", "runId", "operationId", "completion", "changes"]);
  const sessionId = token(data.sessionId); const lifecycle = token(data.lifecycle);
  if (data.version !== 1 || sessionId !== token(expected.sessionId) || lifecycle !== token(expected.lifecycle)) fail();
  const base = { version: 1 as const, sessionId, lifecycle, runId: token(data.runId), operationId: token(data.operationId),
    completion: literal(data.completion, ["success", "partial", "failed", "denied", "cancelled"]) };
  const changes = object(data.changes); const state = literal(changes.state, ["available", "unavailable"]);
  if (state === "unavailable") {
    exact(changes, ["state", "reason"]);
    return bounded({ ...base, changes: { state, reason: literal(changes.reason, CHAT_PATCH_UNAVAILABLE_REASONS) } }, CHAT_OPERATION_MAX_BYTES);
  }
  exact(changes, ["state", "receiptId", "files", "omittedFiles", "uncertainPaths"]);
  if (base.completion === "denied") fail();
  const uncertainPaths = bool(changes.uncertainPaths);
  if (base.completion === "partial" && !uncertainPaths) fail();
  let rowCount = 0; let hunkCount = 0; let textChars = 0;
  const files = array(changes.files, CHAT_OPERATION_MAX_FILES, (value): ChatOperationFile => {
    const file = object(value); exact(file, ["path", "change", "patch"]);
    const path = publicPath(file.path); const change = literal(file.change, ["added", "modified", "deleted", "unchanged"]);
    const patch = object(file.patch); const state = literal(patch.state, ["available", "unavailable"]);
    if (state === "unavailable") {
      exact(patch, ["state", "reason"]);
      return { path, change, patch: { state, reason: literal(patch.reason, CHAT_PATCH_UNAVAILABLE_REASONS) } };
    }
    exact(patch, ["state", "hunks", "truncated", "omittedRows"], ["counts"]);
    let added = 0; let deleted = 0;
    const hunks = array(patch.hunks, CHAT_OPERATION_MAX_HUNKS, (value): ChatDiffHunk => {
      if (++hunkCount > CHAT_OPERATION_MAX_HUNKS) fail();
      const hunk = object(value); exact(hunk, ["oldStart", "newStart", "rows"]);
      const rows = array(hunk.rows, CHAT_OPERATION_MAX_ROWS, (value): ChatDiffRow => {
        if (++rowCount > CHAT_OPERATION_MAX_ROWS) fail();
        const row = object(value); exact(row, ["kind", "text"]);
        const kind = literal(row.kind, ["context", "added", "deleted"]);
        const content = text(row.text, CHAT_OPERATION_MAX_TEXT_CHARS, true);
        textChars += content.length; if (textChars > CHAT_OPERATION_MAX_TEXT_CHARS) fail();
        if (kind === "added") added++; if (kind === "deleted") deleted++;
        return { kind, text: content };
      });
      return { oldStart: integer(hunk.oldStart), newStart: integer(hunk.newStart), rows };
    });
    const truncated = bool(patch.truncated);
    const omittedRows = patch.omittedRows === null ? null : integer(patch.omittedRows);
    if (!truncated && omittedRows !== 0) fail();
    const result: Extract<ChatOperationFile["patch"], { state: "available" }> = { state, hunks, truncated, omittedRows };
    if (Object.hasOwn(patch, "counts")) {
      const counts = object(patch.counts); exact(counts, ["scope", "added", "deleted"]);
      const scope = literal(counts.scope, ["complete", "displayed"]);
      result.counts = { scope, added: integer(counts.added), deleted: integer(counts.deleted) };
      if (result.counts.added < added || result.counts.deleted < deleted
        || ((scope === "displayed" || !truncated) && (result.counts.added !== added || result.counts.deleted !== deleted))) fail();
    }
    return { path, change, patch: result };
  });
  if (new Set(files.map(file => file.path)).size !== files.length) fail();
  return bounded({ ...base, changes: { state, receiptId: token(changes.receiptId), files,
    omittedFiles: integer(changes.omittedFiles), uncertainPaths } }, CHAT_OPERATION_MAX_BYTES);
}
/** A retained slice, not an archive. Callers must evict/drop and disclose omissions. */
export function validateChatOperationRetention(value: unknown, expected: ChatPresentationScope): ChatOperationProjection[] {
  const operations = array(value, CHAT_OPERATION_MAX_RETAINED, item => validateChatOperationProjection(item, expected));
  if (new Set(operations.map(item => item.operationId)).size !== operations.length) fail();
  return bounded(operations, CHAT_OPERATION_MAX_RETAINED_BYTES);
}
