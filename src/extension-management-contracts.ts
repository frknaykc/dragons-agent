/** Skills Hub product contracts only: no filesystem, registry, provider or host access.
 * Keep this module browser-safe so CLI, trusted IPC and renderer reply validation agree.
 * Syntactic validation never authorizes a mutation or verifies catalog/document bytes.
 */
export const SKILL_HUB_MAX_ENTRIES = 64;
export const SKILL_HUB_MAX_DOCUMENT_BYTES = 16_384;
export const SKILL_HUB_MAX_REQUEST_BYTES = 4_096;
export const SKILL_HUB_MAX_RESULT_BYTES = 65_536;

export type SkillHubTarget = Readonly<{ source: "bundled"; id: string; version: string; sha256: string }>;
/** The entire previous pinned identity, not just a version or a renderer-selected path. */
export type SkillHubInstalledRevision = SkillHubTarget;
export type SkillHubInstalledState =
  | Readonly<{ state: "not_installed" }>
  | Readonly<{ state: "installed_unchanged"; revision: SkillHubInstalledRevision }>
  | Readonly<{ state: "locally_modified"; reason: "CONTENT_CHANGED" | "FOREIGN_FILES" | "UNMANAGED" }>
  | Readonly<{ state: "unavailable"; reason: "CORRUPT_INSTALLATION" | "UNAVAILABLE" }>;
export type SkillHubInventoryEntry = Readonly<{
  target: SkillHubTarget;
  sourceState: "available" | "unavailable";
  installed: SkillHubInstalledState;
}>;
export type SkillHubRequest =
  | Readonly<{ action: "list"; source: "bundled"; scope: "USER" }>
  | Readonly<{ action: "preview"; source: "bundled"; scope: "USER"; id: string; version: string }>
  | Readonly<{ action: "install"; scope: "USER"; target: SkillHubTarget; expectedInstalled: null; confirmed: true }>
  | Readonly<{ action: "update"; scope: "USER"; target: SkillHubTarget; expectedInstalled: SkillHubInstalledRevision; confirmed: true }>
  | Readonly<{ action: "remove"; scope: "USER"; target: SkillHubTarget; expectedInstalled: SkillHubInstalledRevision; confirmed: true }>;

export type SkillHubErrorCode =
  | "INVALID_MESSAGE" | "UNSUPPORTED_SOURCE" | "UNSUPPORTED_SCOPE" | "NOT_FOUND"
  | "CONFLICT" | "BUSY" | "NO_SESSION" | "STALE_SESSION" | "CLOSED"
  | "MODIFIED_INSTALLATION" | "CORRUPT_INSTALLATION" | "SOURCE_CHANGED"
  | "UNAVAILABLE" | "CONFIRMATION_REQUIRED" | "CANCELLED";
export type SkillHubResult =
  | Readonly<{ ok: false; error: Readonly<{ code: SkillHubErrorCode }> }>
  | Readonly<{ ok: true; action: "list"; source: "bundled"; scope: "USER"; entries: readonly SkillHubInventoryEntry[] }>
  | Readonly<{ ok: true; action: "preview"; scope: "USER"; target: SkillHubTarget; installed: SkillHubInstalledState; content: string }>
  | Readonly<{ ok: true; action: "install"; scope: "USER"; target: SkillHubTarget; previous: null; current: SkillHubInstalledRevision }>
  | Readonly<{ ok: true; action: "update"; scope: "USER"; target: SkillHubTarget; previous: SkillHubInstalledRevision; current: SkillHubInstalledRevision }>
  | Readonly<{ ok: true; action: "remove"; scope: "USER"; target: SkillHubTarget; previous: SkillHubInstalledRevision; current: null }>;

/** Proposed narrow Desktop command; integration with bridge/preload remains a separate step.
 * `content` is JSON for SkillHubRequest, matching the existing flat-string IPC protocol.
 * Profile/workspace ownership comes from the host; sessionId is an admission guard only.
 */
export type DesktopSkillHubCommand = Readonly<{ type: "skills_hub"; sessionId: string; content: string }>;

export class SkillHubContractError extends Error {
  constructor(readonly code: SkillHubErrorCode = "INVALID_MESSAGE") {
    super(`Invalid Skills Hub contract (${code}).`);
    this.name = "SkillHubContractError";
  }
}

const ID = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const VERSION = /^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ERROR_CODES: readonly SkillHubErrorCode[] = [
  "INVALID_MESSAGE", "UNSUPPORTED_SOURCE", "UNSUPPORTED_SCOPE", "NOT_FOUND", "CONFLICT", "BUSY", "NO_SESSION",
  "STALE_SESSION", "CLOSED", "MODIFIED_INSTALLATION", "CORRUPT_INSTALLATION", "SOURCE_CHANGED", "UNAVAILABLE",
  "CONFIRMATION_REQUIRED", "CANCELLED",
];
const encoder = new TextEncoder();
function fail(code: SkillHubErrorCode = "INVALID_MESSAGE"): never { throw new SkillHubContractError(code); }

/** Inspect own data properties before reading values; never invoke getters/toJSON. */
function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail();
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail();
  const keys = Reflect.ownKeys(value);
  if (keys.length > 8) fail();
  const copy: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    if (typeof key !== "string") fail();
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !("value" in descriptor)) fail();
    copy[key] = descriptor.value;
  }
  return copy;
}
function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail();
}
function literal<T extends string>(value: unknown, allowed: readonly T[], code?: SkillHubErrorCode): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) fail(code);
  return value as T;
}
function token(value: unknown, pattern: RegExp, maximum: number): string {
  if (typeof value !== "string" || value.length > maximum || !pattern.test(value)) fail();
  return value;
}
function source(value: unknown): "bundled" { return literal(value, ["bundled"], "UNSUPPORTED_SOURCE"); }
function scope(value: unknown): "USER" { return literal(value, ["USER"], "UNSUPPORTED_SCOPE"); }
function target(value: unknown): SkillHubTarget {
  const data = object(value);
  exact(data, ["source", "id", "version", "sha256"]);
  return { source: source(data.source), id: token(data.id, ID, 64), version: token(data.version, VERSION, 29), sha256: token(data.sha256, SHA256, 64) };
}
function sameTarget(left: SkillHubTarget, right: SkillHubTarget): boolean {
  return left.source === right.source && left.id === right.id && left.version === right.version && left.sha256 === right.sha256;
}
function newerVersion(next: string, previous: string): boolean {
  const a = next.split(".").map(Number);
  const b = previous.split(".").map(Number);
  for (let index = 0; index < 3; index++) {
    if (a[index] !== b[index]) return a[index]! > b[index]!;
  }
  return false;
}
/** Call only on reconstructed, bounded objects, never raw boundary input. */
function bounded<T>(value: T, maximum: number): T {
  if (encoder.encode(JSON.stringify(value)).length > maximum) fail();
  return value;
}

export function validateSkillHubRequest(value: unknown): SkillHubRequest {
  const data = object(value);
  const action = literal(data.action, ["list", "preview", "install", "update", "remove"]);
  const selectedScope = scope(data.scope);
  let result: SkillHubRequest;
  if (action === "list" || action === "preview") {
    exact(data, action === "list" ? ["action", "source", "scope"] : ["action", "source", "scope", "id", "version"]);
    const selectedSource = source(data.source);
    result = action === "list" ? { action, source: selectedSource, scope: selectedScope }
      : { action, source: selectedSource, scope: selectedScope, id: token(data.id, ID, 64), version: token(data.version, VERSION, 29) };
  } else {
    if (data.confirmed !== true) fail("CONFIRMATION_REQUIRED");
    exact(data, ["action", "scope", "target", "expectedInstalled", "confirmed"]);
    const selectedTarget = target(data.target);
    if (action === "install") {
      if (data.expectedInstalled !== null) fail();
      result = { action, scope: selectedScope, target: selectedTarget, expectedInstalled: null, confirmed: true };
    } else {
      const expectedInstalled = target(data.expectedInstalled);
      if (expectedInstalled.source !== selectedTarget.source || expectedInstalled.id !== selectedTarget.id) fail();
      if (action === "remove" && !sameTarget(expectedInstalled, selectedTarget)) fail();
      if (action === "update" && !newerVersion(selectedTarget.version, expectedInstalled.version)) fail("CONFLICT");
      result = { action, scope: selectedScope, target: selectedTarget, expectedInstalled, confirmed: true };
    }
  }
  return bounded(result, SKILL_HUB_MAX_REQUEST_BYTES);
}

export function validateDesktopSkillHubCommand(value: unknown): DesktopSkillHubCommand {
  const data = object(value);
  exact(data, ["type", "sessionId", "content"]);
  literal(data.type, ["skills_hub"]);
  const sessionId = token(data.sessionId, SESSION_ID, 36);
  if (typeof data.content !== "string" || data.content.length > SKILL_HUB_MAX_REQUEST_BYTES
    || encoder.encode(data.content).length > SKILL_HUB_MAX_REQUEST_BYTES) fail();
  let decoded: unknown;
  try { decoded = JSON.parse(data.content) as unknown; } catch { fail(); }
  validateSkillHubRequest(decoded);
  return { type: "skills_hub", sessionId, content: data.content };
}

function installedState(value: unknown, selectedTarget: SkillHubTarget): SkillHubInstalledState {
  const data = object(value);
  const state = literal(data.state, ["not_installed", "installed_unchanged", "locally_modified", "unavailable"]);
  if (state === "not_installed") {
    exact(data, ["state"]);
    return { state };
  }
  if (state === "installed_unchanged") {
    exact(data, ["state", "revision"]);
    const revision = target(data.revision);
    if (revision.id !== selectedTarget.id || revision.source !== selectedTarget.source) fail();
    return { state, revision };
  }
  exact(data, ["state", "reason"]);
  return state === "locally_modified" ? { state, reason: literal(data.reason, ["CONTENT_CHANGED", "FOREIGN_FILES", "UNMANAGED"]) }
    : { state, reason: literal(data.reason, ["CORRUPT_INSTALLATION", "UNAVAILABLE"]) };
}
function inventory(value: unknown): SkillHubInventoryEntry[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > SKILL_HUB_MAX_ENTRIES) fail();
  // Dense arrays with ordinary own elements only; reject accessors/extra keys and holes.
  if (Reflect.ownKeys(value).length !== value.length + 1) fail();
  const entries: SkillHubInventoryEntry[] = [];
  const identities = new Set<string>();
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor?.enumerable || !("value" in descriptor)) fail();
    const data = object(descriptor.value);
    exact(data, ["target", "sourceState", "installed"]);
    const selectedTarget = target(data.target);
    const key = `${selectedTarget.source}/${selectedTarget.id}/${selectedTarget.version}`;
    if (identities.has(key)) fail();
    identities.add(key);
    entries.push({ target: selectedTarget, sourceState: literal(data.sourceState, ["available", "unavailable"]), installed: installedState(data.installed, selectedTarget) });
  }
  return entries;
}
function document(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > SKILL_HUB_MAX_DOCUMENT_BYTES
    || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\uD800-\uDFFF]/u.test(value)
    || encoder.encode(value).length > SKILL_HUB_MAX_DOCUMENT_BYTES) fail();
  return value;
}

/** Validate replies against the admitted request, not merely a free-standing shape.
 * The host must separately verify bytes/digests under its mutation lock. A renderer must
 * additionally discard completions from an obsolete session/profile/navigation generation.
 */
export function validateSkillHubResult(value: unknown, request: SkillHubRequest): SkillHubResult {
  const admitted = validateSkillHubRequest(request);
  const data = object(value);
  if (data.ok === false) {
    exact(data, ["ok", "error"]);
    const error = object(data.error);
    exact(error, ["code"]);
    return { ok: false, error: { code: literal(error.code, ERROR_CODES) } };
  }
  if (data.ok !== true || data.action !== admitted.action) fail();
  const selectedScope = scope(data.scope);
  let result: SkillHubResult;
  if (admitted.action === "list") {
    exact(data, ["ok", "action", "scope", "source", "entries"]);
    result = { ok: true, action: "list", scope: selectedScope, source: source(data.source), entries: inventory(data.entries) };
  } else if (admitted.action === "preview") {
    exact(data, ["ok", "action", "scope", "target", "installed", "content"]);
    const selectedTarget = target(data.target);
    if (selectedTarget.source !== admitted.source || selectedTarget.id !== admitted.id || selectedTarget.version !== admitted.version) fail();
    result = { ok: true, action: "preview", scope: selectedScope, target: selectedTarget, installed: installedState(data.installed, selectedTarget), content: document(data.content) };
  } else {
    exact(data, ["ok", "action", "scope", "target", "previous", "current"]);
    const selectedTarget = target(data.target);
    if (!sameTarget(selectedTarget, admitted.target)) fail();
    if (admitted.action === "install") {
      if (data.previous !== null) fail();
      const current = target(data.current);
      if (!sameTarget(current, admitted.target)) fail();
      result = { ok: true, action: "install", scope: selectedScope, target: selectedTarget, previous: null, current };
    } else {
      const previous = target(data.previous);
      if (!sameTarget(previous, admitted.expectedInstalled)) fail();
      if (admitted.action === "remove") {
        if (data.current !== null) fail();
        result = { ok: true, action: "remove", scope: selectedScope, target: selectedTarget, previous, current: null };
      } else {
        const current = target(data.current);
        if (!sameTarget(current, admitted.target)) fail();
        result = { ok: true, action: "update", scope: selectedScope, target: selectedTarget, previous, current };
      }
    }
  }
  return bounded(result, SKILL_HUB_MAX_RESULT_BYTES);
}
