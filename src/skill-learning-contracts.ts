/** Pure presentation contracts. No recorder/run proof is accepted here. These validators
 * do not register IPC commands, grant authority, or implement persistence. */
export const SKILL_LEARNING_MAX_REQUEST_BYTES = 4096;
export const SKILL_LEARNING_MAX_RESULT_BYTES = 262_144;
export const SKILL_LEARNING_MAX_ENTRIES = 256;
export const SKILL_LEARNING_RETENTION_DAYS = 365;
export const SKILL_LEARNING_DEDUPE_DAYS = 30;
export const SKILL_LEARNING_ERROR_CODES = [
  "INVALID_REQUEST", "CONFIRMATION_REQUIRED", "CONFLICT", "STALE_SESSION", "BUSY",
  "DISABLED", "LEGACY_STATE", "CORRUPT_STATE", "LINKED_STATE", "OVERSIZED_STATE",
  "UNAVAILABLE", "IO_ERROR", "CAPACITY", "CLOCK_ANOMALY", "CANCELLED", "CLOSED",
] as const;
export type SkillLearningErrorCode = typeof SKILL_LEARNING_ERROR_CODES[number];
export class SkillLearningContractError extends Error {
  constructor(readonly code: SkillLearningErrorCode = "INVALID_REQUEST") {
    super(`Skill learning request failed (${code}).`);
    this.name = "SkillLearningContractError";
  }
}
/** Host-issued opaque snapshot token (not a disk path or a caller's run identity).
 * generation binds session/profile/workspace ownership; snapshot binds exact store state. */
export type SkillLearningPin = { generation: string; snapshot: string };
export type SkillLearningTarget =
  | { scope: "USER"; workspace: null; id: string; digest: string }
  | { scope: "PROJECT"; workspace: string; id: string; digest: string };
export type SkillLearningSuggestion =
  | { target: SkillLearningTarget; kind: "maintenance"; reason: "no_observation" | "changed" | "stale"; other: null }
  | { target: SkillLearningTarget; kind: "archive"; reason: "stale"; other: null }
  | { target: SkillLearningTarget; kind: "merge"; reason: "duplicate"; other: SkillLearningTarget };
export type SkillLearningRequest =
  | { action: "status" }
  | { action: "usage" }
  | { action: "suggestions" }
  | { action: "enable" | "disable" | "reset"; expected: SkillLearningPin; confirmed: true }
  | { action: "dismiss" | "archive"; expected: SkillLearningPin; confirmed: true; suggestion: SkillLearningSuggestion };
export type DesktopSkillLearningCommand = { type: "skills_learning"; sessionId: string; content: string };
export type SkillLearningStoreState = "absent" | "ready" | "legacy" | "corrupt" | "linked" | "oversized" | "unavailable";
export type SkillLearningStatus = {
  pin: SkillLearningPin;
  state: SkillLearningStoreState;
  /** Effective recording, never merely preference intent on a damaged store. */
  enabled: boolean;
  /** Bounded known losses in this host lifetime; not a durable complete ledger. */
  dropped: number;
  lastError: SkillLearningErrorCode | null;
  evidence: "committed_context_inclusion";
  coverage: "bounded_not_complete";
  lossScope: "host_lifetime";
  retentionDays: 365;
  dedupeDays: 30;
};
export type SkillLearningUsage = {
  target: SkillLearningTarget; count: number; firstIncludedAt: string; lastIncludedAt: string;
  revisionState: "current" | "historical" | "missing";
};
export type SkillLearningResult =
  | { ok: false; action: SkillLearningRequest["action"]; code: SkillLearningErrorCode }
  | { ok: true; action: "status"; status: SkillLearningStatus }
  | { ok: true; action: "usage"; status: SkillLearningStatus; entries: SkillLearningUsage[] }
  | { ok: true; action: "suggestions"; status: SkillLearningStatus; entries: SkillLearningSuggestion[] }
  | { ok: true; action: "enable" | "disable" | "reset"; status: SkillLearningStatus; expected: SkillLearningPin }
  | { ok: true; action: "dismiss" | "archive"; status: SkillLearningStatus; expected: SkillLearningPin; suggestion: SkillLearningSuggestion };

const encoder = new TextEncoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const ID = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const ACTIONS = ["status", "usage", "suggestions", "enable", "disable", "reset", "dismiss", "archive"] as const;
function fail(code: SkillLearningErrorCode = "INVALID_REQUEST"): never { throw new SkillLearningContractError(code); }
function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail();
  const keys = Reflect.ownKeys(value);
  if (keys.length > 16) fail();
  const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    if (typeof key !== "string") fail();
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !("value" in descriptor)) fail();
    result[key] = descriptor.value;
  }
  return result;
}
function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail();
}
function literal<T extends string>(value: unknown, choices: readonly T[]): T {
  if (typeof value !== "string" || !choices.includes(value as T)) fail();
  return value as T;
}
function token(value: unknown, pattern: RegExp, maximum: number): string {
  if (typeof value !== "string" || value.length > maximum || !pattern.test(value)) fail();
  return value;
}
function integer(value: unknown, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) fail();
  return value;
}
function bounded<T>(value: T, maximum: number): T {
  // Only reconstructed objects reach JSON serialization, never raw caller values.
  if (encoder.encode(JSON.stringify(value)).length > maximum) fail();
  return value;
}
function pin(value: unknown): SkillLearningPin {
  const data = object(value);
  exact(data, ["generation", "snapshot"]);
  return { generation: token(data.generation, UUID, 36), snapshot: token(data.snapshot, UUID, 36) };
}
function samePin(a: SkillLearningPin, b: SkillLearningPin): boolean { return a.generation === b.generation && a.snapshot === b.snapshot; }
function target(value: unknown): SkillLearningTarget {
  const data = object(value);
  exact(data, ["scope", "workspace", "id", "digest"]);
  const scope = literal(data.scope, ["USER", "PROJECT"]);
  const id = token(data.id, ID, 64);
  const digest = token(data.digest, DIGEST, 64);
  if (scope === "USER") {
    if (data.workspace !== null) fail();
    return { scope, workspace: null, id, digest };
  }
  return { scope, workspace: token(data.workspace, DIGEST, 64), id, digest };
}
function targetKey(value: SkillLearningTarget): string { return `${value.scope}:${value.workspace}:${value.id}:${value.digest}`; }
function suggestion(value: unknown): SkillLearningSuggestion {
  const data = object(value);
  exact(data, ["target", "kind", "reason", "other"]);
  const selected = target(data.target);
  const kind = literal(data.kind, ["maintenance", "archive", "merge"]);
  if (kind === "merge") {
    const reason = literal(data.reason, ["duplicate"]);
    const other = target(data.other);
    if (selected.scope !== other.scope || selected.workspace !== other.workspace || selected.id === other.id || selected.digest !== other.digest) fail();
    return { target: selected, kind, reason, other };
  }
  if (data.other !== null) fail();
  if (kind === "archive") return { target: selected, kind, reason: literal(data.reason, ["stale"]), other: null };
  return { target: selected, kind, reason: literal(data.reason, ["no_observation", "changed", "stale"]), other: null };
}
function suggestionKey(value: SkillLearningSuggestion): string {
  return `${targetKey(value.target)}:${value.kind}:${value.reason}:${value.other === null ? "" : targetKey(value.other)}`;
}
export function validateSkillLearningRequest(value: unknown): SkillLearningRequest {
  const data = object(value);
  const action = literal(data.action, ACTIONS);
  if (action === "status" || action === "usage" || action === "suggestions") {
    exact(data, ["action"]);
    return { action };
  }
  const targeted = action === "dismiss" || action === "archive";
  exact(data, targeted ? ["action", "expected", "confirmed", "suggestion"] : ["action", "expected", "confirmed"]);
  if (data.confirmed !== true) fail("CONFIRMATION_REQUIRED");
  const expected = pin(data.expected);
  if (targeted) {
    const selected = suggestion(data.suggestion);
    if (action === "archive" && (selected.kind !== "archive" || selected.target.scope !== "USER")) fail();
    return bounded({ action, expected, confirmed: true, suggestion: selected }, SKILL_LEARNING_MAX_REQUEST_BYTES);
  }
  return bounded({ action, expected, confirmed: true }, SKILL_LEARNING_MAX_REQUEST_BYTES);
}
export function validateDesktopSkillLearningCommand(value: unknown): DesktopSkillLearningCommand {
  const data = object(value);
  exact(data, ["type", "sessionId", "content"]);
  literal(data.type, ["skills_learning"]);
  const sessionId = token(data.sessionId, UUID, 36);
  if (typeof data.content !== "string" || data.content.length > SKILL_LEARNING_MAX_REQUEST_BYTES
    || encoder.encode(data.content).length > SKILL_LEARNING_MAX_REQUEST_BYTES) fail();
  let decoded: unknown;
  try { decoded = JSON.parse(data.content) as unknown; } catch { fail(); }
  validateSkillLearningRequest(decoded);
  return { type: "skills_learning", sessionId, content: data.content };
}
function status(value: unknown): SkillLearningStatus {
  const data = object(value);
  exact(data, ["pin", "state", "enabled", "dropped", "lastError", "evidence", "coverage", "lossScope", "retentionDays", "dedupeDays"]);
  const state = literal(data.state, ["absent", "ready", "legacy", "corrupt", "linked", "oversized", "unavailable"]);
  if (typeof data.enabled !== "boolean" || (data.enabled && state !== "ready")
    || data.retentionDays !== SKILL_LEARNING_RETENTION_DAYS || data.dedupeDays !== SKILL_LEARNING_DEDUPE_DAYS) fail();
  return {
    pin: pin(data.pin), state, enabled: data.enabled, dropped: integer(data.dropped, 0, 1_000_000),
    lastError: data.lastError === null ? null : literal(data.lastError, SKILL_LEARNING_ERROR_CODES),
    evidence: literal(data.evidence, ["committed_context_inclusion"]),
    coverage: literal(data.coverage, ["bounded_not_complete"]), lossScope: literal(data.lossScope, ["host_lifetime"]),
    retentionDays: 365, dedupeDays: 30,
  };
}
function timestamp(value: unknown): string {
  const result = token(value, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, 24);
  const date = new Date(result);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== result) fail();
  return result;
}
function usage(value: unknown): SkillLearningUsage {
  const data = object(value);
  exact(data, ["target", "count", "firstIncludedAt", "lastIncludedAt", "revisionState"]);
  const firstIncludedAt = timestamp(data.firstIncludedAt);
  const lastIncludedAt = timestamp(data.lastIncludedAt);
  if (firstIncludedAt > lastIncludedAt) fail();
  return { target: target(data.target), count: integer(data.count, 1, 4096), firstIncludedAt, lastIncludedAt,
    revisionState: literal(data.revisionState, ["current", "historical", "missing"]) };
}
function entries<T>(value: unknown, parse: (entry: unknown) => T, key: (entry: T) => string): T[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > SKILL_LEARNING_MAX_ENTRIES
    || Reflect.ownKeys(value).length !== value.length + 1) fail();
  const result: T[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor?.enumerable || !("value" in descriptor)) fail();
    const item = parse(descriptor.value);
    const identity = key(item);
    if (seen.has(identity)) fail();
    seen.add(identity);
    result.push(item);
  }
  return result;
}
/** Reply validation does not establish provenance. Hosts revalidate pinned state under
 * lock; clients separately discard stale ownership/navigation-generation completions. */
export function validateSkillLearningResult(value: unknown, request: SkillLearningRequest): SkillLearningResult {
  const admitted = validateSkillLearningRequest(request);
  const data = object(value);
  const action = literal(data.action, ACTIONS);
  if (action !== admitted.action) fail();
  if (data.ok === false) {
    exact(data, ["ok", "action", "code"]);
    return { ok: false, action, code: literal(data.code, SKILL_LEARNING_ERROR_CODES) };
  }
  if (data.ok !== true) fail();
  const view = status(data.status);
  let result: SkillLearningResult;
  if (admitted.action === "status") {
    exact(data, ["ok", "action", "status"]);
    result = { ok: true, action: "status", status: view };
  } else if (admitted.action === "usage" || admitted.action === "suggestions") {
    exact(data, ["ok", "action", "status", "entries"]);
    if (view.state !== "ready" && view.state !== "absent") fail();
    if (admitted.action === "usage") result = { ok: true, action: "usage", status: view, entries: entries(data.entries, usage, (item) => targetKey(item.target)) };
    else result = { ok: true, action: "suggestions", status: view, entries: entries(data.entries, suggestion, suggestionKey) };
    if (view.state === "absent" && result.entries.length !== 0) fail();
  } else {
    const targeted = admitted.action === "dismiss" || admitted.action === "archive";
    exact(data, targeted ? ["ok", "action", "status", "expected", "suggestion"] : ["ok", "action", "status", "expected"]);
    const expected = pin(data.expected);
    if (!samePin(expected, admitted.expected) || view.pin.generation !== expected.generation || view.pin.snapshot === expected.snapshot) fail();
    if (admitted.action === "enable" && (!view.enabled || view.state !== "ready")) fail();
    if ((admitted.action === "disable" || admitted.action === "reset") && view.enabled) fail();
    if (admitted.action === "reset" && view.state !== "ready") fail();
    if ("suggestion" in admitted) {
      if (view.state !== "ready") fail();
      const selected = suggestion(data.suggestion);
      if (suggestionKey(selected) !== suggestionKey(admitted.suggestion)) fail();
      result = { ok: true, action: admitted.action, status: view, expected, suggestion: selected };
    } else result = { ok: true, action: admitted.action, status: view, expected };
  }
  return bounded(result, SKILL_LEARNING_MAX_RESULT_BYTES);
}
