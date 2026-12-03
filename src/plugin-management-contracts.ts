/** Browser-safe product boundary only; no catalog access, factory loading or execution.
 * Syntax/consent validation does not establish trusted source bytes, ownership or authority.
 * Keep the reviewed SDK catalog and Skills Hub contracts independent of this product DTO.
 */
import { LAYOUT_PRESETS, THEME_IDS } from "./desktop-appearance.js";
import type { PluginManifest } from "./plugins.js";
import type { PluginUiPanel, PluginUiSlot } from "./desktop/plugin-ui.js";

export const PLUGIN_MANAGEMENT_MAX_ENTRIES = 64;
export const PLUGIN_MANAGEMENT_MAX_REQUEST_BYTES = 4_096;
export const PLUGIN_MANAGEMENT_MAX_RESULT_BYTES = 65_536;
export const PLUGIN_MANAGEMENT_MAX_UI_BYTES = 8_192;
export const PLUGIN_MANAGEMENT_ERROR_CODES = [
  "INVALID_MESSAGE", "UNSUPPORTED_SOURCE", "UNSUPPORTED_SCOPE", "NOT_FOUND", "CONFIRMATION_REQUIRED",
  "CONFLICT", "MODIFIED_INSTALLATION", "CORRUPT_INSTALLATION", "SOURCE_CHANGED", "CORRUPT_ENABLEMENT",
  "FACTORY_UNAVAILABLE", "UNAVAILABLE", "BUSY", "NO_SESSION", "STALE_SESSION", "CLOSED", "CANCELLED",
] as const;
export type PluginManagementErrorCode = typeof PLUGIN_MANAGEMENT_ERROR_CODES[number];
export type PluginManagementTarget = Readonly<{ source: "bundled"; id: string; version: string; sha256: string }>;
/** null means a verified missing enablement store on successful reads, not a reset token. */
export type PluginEnablementRevision = string | null;
export type PluginManagementInstalledState =
  | Readonly<{ state: "not_installed" }>
  | Readonly<{ state: "installed_unchanged"; revision: PluginManagementTarget }>
  | Readonly<{ state: "locally_modified"; reason: "CONTENT_CHANGED" | "FOREIGN_FILES" | "UNMANAGED" }>
  | Readonly<{ state: "unavailable"; reason: "CORRUPT_INSTALLATION" | "UNAVAILABLE" }>;
export type PluginManagementEnablement =
  | Readonly<{ state: "disabled" }>
  | Readonly<{ state: "enabled"; target: PluginManagementTarget }>
  | Readonly<{ state: "invalidated"; target: PluginManagementTarget; reason: "INSTALLATION_CHANGED" | "NOT_INSTALLED" | "FACTORY_UNAVAILABLE" }>
  | Readonly<{ state: "unavailable"; reason: "CORRUPT_ENABLEMENT" | "UNAVAILABLE" }>;
/** Host-authored, validated presentation projection, not manifest-defined executable UI.
 * The existing catalog accent has no supported palette mapping; never guess one.
 */
export type PluginManagementUiContribution = Readonly<{
  pluginId: string;
  version: string;
  panels: readonly PluginUiPanel[];
  slots: readonly PluginUiSlot[];
  appearance: Readonly<{ state: "none" }>
    | Readonly<{ state: "supported"; theme: typeof THEME_IDS[number] }>
    | Readonly<{ state: "unsupported"; reason: "ACCENT_NOT_SUPPORTED" }>;
  layout: Readonly<{ state: "none" }>
    | Readonly<{ state: "supported"; preset: Exclude<typeof LAYOUT_PRESETS[number], "custom"> }>
    | Readonly<{ state: "unsupported"; reason: "SPLIT_NOT_SUPPORTED" }>;
}>;
export type PluginManagementUiState =
  | Readonly<{ state: "none" }>
  | Readonly<{ state: "visible"; target: PluginManagementTarget; contribution: PluginManagementUiContribution }>
  | Readonly<{ state: "unavailable"; reason: "INVALID_UI" | "UNAVAILABLE" }>;
export type PluginManagementEntry = Readonly<{
  target: PluginManagementTarget;
  sourceState: "available" | "unavailable";
  installed: PluginManagementInstalledState;
  enablement: PluginManagementEnablement;
  ui: PluginManagementUiState;
}>;
type Consent = Readonly<{
  scope: "PROFILE";
  target: PluginManagementTarget;
  expectedEnabled: PluginManagementTarget | null;
  expectedEnablementRevision: PluginEnablementRevision;
  confirmed: true;
}>;
export type PluginManagementMutation =
  | (Consent & Readonly<{ action: "install"; expectedInstalled: null }>)
  | (Consent & Readonly<{ action: "update" | "remove" | "enable" | "disable"; expectedInstalled: PluginManagementTarget }>);
export type PluginManagementRequest =
  | Readonly<{ action: "list"; source: "bundled"; scope: "PROFILE" }>
  | Readonly<{ action: "show"; source: "bundled"; scope: "PROFILE"; id: string; version: string }>
  | PluginManagementMutation;
export type PluginManagementResult =
  | Readonly<{ ok: false; error: Readonly<{ code: PluginManagementErrorCode }> }>
  | Readonly<{ ok: true; action: "list"; source: "bundled"; scope: "PROFILE";
      enablementRevision: PluginEnablementRevision; entries: readonly PluginManagementEntry[] }>
  | Readonly<{ ok: true; action: "show"; scope: "PROFILE"; enablementRevision: PluginEnablementRevision;
      entry: PluginManagementEntry; manifest: PluginManifest }>
  | Readonly<{ ok: true; action: PluginManagementMutation["action"]; scope: "PROFILE"; target: PluginManagementTarget;
      previous: PluginManagementTarget | null; current: PluginManagementTarget | null;
      previousEnabled: PluginManagementTarget | null; currentEnabled: PluginManagementTarget | null; enablementRevision: string }>;
/** Proposed flat-string bridge command; NOT added to DesktopBridge's admitted union. */
export type DesktopPluginManagementCommand = Readonly<{ type: "plugins"; sessionId: string; content: string }>;

export class PluginManagementContractError extends Error {
  constructor(readonly code: PluginManagementErrorCode = "INVALID_MESSAGE") {
    super(`Invalid plugin management contract (${code}).`);
    this.name = "PluginManagementContractError";
  }
}
const ID = /^[a-z][a-z0-9-]{0,31}$/;
const VERSION = /^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
const SHA256 = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const encoder = new TextEncoder();
function fail(code: PluginManagementErrorCode = "INVALID_MESSAGE"): never { throw new PluginManagementContractError(code); }
function object(value: unknown, keys?: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail();
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail();
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length > 10) fail();
  const copy: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of ownKeys) {
    if (typeof key !== "string") fail();
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !("value" in descriptor)) fail();
    copy[key] = descriptor.value;
  }
  if (keys) exact(copy, keys);
  return copy;
}
function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail();
}
function literal<T extends string>(value: unknown, allowed: readonly T[], code?: PluginManagementErrorCode): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) fail(code);
  return value as T;
}
function token(value: unknown, pattern: RegExp, maximum: number): string {
  if (typeof value !== "string" || value.length > maximum || pattern.exec(value)?.[0] !== value) fail();
  return value;
}
function text(value: unknown, maximum: number): string {
  if (typeof value !== "string" || !value.length || value.length > maximum
    || /[\x00-\x1f\x7f-\x9f\uD800-\uDFFF]/u.test(value)) fail();
  return value;
}
function array<T>(value: unknown, maximum: number, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > maximum
    || Reflect.ownKeys(value).length !== value.length + 1) fail();
  const result: T[] = [];
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor?.enumerable || !("value" in descriptor)) fail();
    result.push(parse(descriptor.value));
  }
  return result;
}
/** Serialize reconstructed bounded data only, never a caller's toJSON/getter. */
function bounded<T>(value: T, maximum: number): T {
  if (encoder.encode(JSON.stringify(value)).length > maximum) fail();
  return value;
}
function source(value: unknown): "bundled" { return literal(value, ["bundled"], "UNSUPPORTED_SOURCE"); }
function scope(value: unknown): "PROFILE" { return literal(value, ["PROFILE"], "UNSUPPORTED_SCOPE"); }
function revision(value: unknown): PluginEnablementRevision { return value === null ? null : token(value, UUID, 36); }
function target(value: unknown): PluginManagementTarget {
  const data = object(value, ["source", "id", "version", "sha256"]);
  return { source: source(data.source), id: token(data.id, ID, 32), version: token(data.version, VERSION, 29), sha256: token(data.sha256, SHA256, 64) };
}
function nullableTarget(value: unknown): PluginManagementTarget | null { return value === null ? null : target(value); }
function same(a: PluginManagementTarget | null, b: PluginManagementTarget | null): boolean {
  return a === null || b === null ? a === b : a.source === b.source && a.id === b.id && a.version === b.version && a.sha256 === b.sha256;
}
function identity(a: PluginManagementTarget, b: PluginManagementTarget): void { if (a.source !== b.source || a.id !== b.id) fail(); }
function newer(a: string, b: string): boolean {
  const next = a.split(".").map(Number); const previous = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (next[i] !== previous[i]) return next[i]! > previous[i]!;
  return false;
}

export function validatePluginManagementRequest(value: unknown): PluginManagementRequest {
  const data = object(value);
  const action = literal(data.action, ["list", "show", "install", "update", "remove", "enable", "disable"]);
  const selectedScope = scope(data.scope);
  let result: PluginManagementRequest;
  if (action === "list" || action === "show") {
    exact(data, action === "list" ? ["action", "source", "scope"] : ["action", "source", "scope", "id", "version"]);
    const selectedSource = source(data.source);
    result = action === "list" ? { action, source: selectedSource, scope: selectedScope }
      : { action, source: selectedSource, scope: selectedScope, id: token(data.id, ID, 32), version: token(data.version, VERSION, 29) };
  } else {
    if (data.confirmed !== true) fail("CONFIRMATION_REQUIRED");
    exact(data, ["action", "scope", "target", "expectedInstalled", "expectedEnabled", "expectedEnablementRevision", "confirmed"]);
    const selected = target(data.target);
    const expectedEnabled = nullableTarget(data.expectedEnabled);
    const expectedEnablementRevision = revision(data.expectedEnablementRevision);
    if (expectedEnabled !== null) {
      identity(selected, expectedEnabled);
      if (expectedEnablementRevision === null) fail();
    }
    const consent: Consent = { scope: selectedScope, target: selected, expectedEnabled, expectedEnablementRevision, confirmed: true };
    if (action === "install") {
      if (data.expectedInstalled !== null || expectedEnabled !== null) fail();
      result = { ...consent, action, expectedInstalled: null };
    } else {
      const expectedInstalled = target(data.expectedInstalled);
      identity(selected, expectedInstalled);
      if (action === "update") { if (!newer(selected.version, expectedInstalled.version)) fail("CONFLICT"); }
      else if (!same(selected, expectedInstalled)) fail();
      if (action === "enable" && same(selected, expectedEnabled)) fail("CONFLICT");
      if (action === "disable" && expectedEnabled === null) fail("CONFLICT");
      result = { ...consent, action, expectedInstalled };
    }
  }
  return bounded(result, PLUGIN_MANAGEMENT_MAX_REQUEST_BYTES);
}

export function validateDesktopPluginManagementCommand(value: unknown): DesktopPluginManagementCommand {
  const data = object(value, ["type", "sessionId", "content"]);
  literal(data.type, ["plugins"]);
  const sessionId = token(data.sessionId, UUID, 36);
  if (typeof data.content !== "string" || data.content.length > PLUGIN_MANAGEMENT_MAX_REQUEST_BYTES
    || encoder.encode(data.content).length > PLUGIN_MANAGEMENT_MAX_REQUEST_BYTES) fail();
  let decoded: unknown;
  try { decoded = JSON.parse(data.content) as unknown; } catch { fail(); }
  validatePluginManagementRequest(decoded);
  return { type: "plugins", sessionId, content: data.content };
}

function installed(value: unknown, selected: PluginManagementTarget): PluginManagementInstalledState {
  const data = object(value);
  const state = literal(data.state, ["not_installed", "installed_unchanged", "locally_modified", "unavailable"]);
  if (state === "not_installed") { exact(data, ["state"]); return { state }; }
  if (state === "installed_unchanged") {
    exact(data, ["state", "revision"]); const pin = target(data.revision); identity(selected, pin);
    return { state, revision: pin };
  }
  exact(data, ["state", "reason"]);
  return state === "locally_modified" ? { state, reason: literal(data.reason, ["CONTENT_CHANGED", "FOREIGN_FILES", "UNMANAGED"]) }
    : { state, reason: literal(data.reason, ["CORRUPT_INSTALLATION", "UNAVAILABLE"]) };
}
function enablement(value: unknown, selected: PluginManagementTarget, current: PluginManagementInstalledState,
  generation: PluginEnablementRevision): PluginManagementEnablement {
  const data = object(value);
  const state = literal(data.state, ["disabled", "enabled", "invalidated", "unavailable"]);
  if (state === "disabled") { exact(data, ["state"]); return { state }; }
  if (state === "unavailable") {
    exact(data, ["state", "reason"]);
    return { state, reason: literal(data.reason, ["CORRUPT_ENABLEMENT", "UNAVAILABLE"]) };
  }
  exact(data, state === "enabled" ? ["state", "target"] : ["state", "target", "reason"]);
  const pin = target(data.target); identity(selected, pin);
  if (generation === null) fail();
  const matches = current.state === "installed_unchanged" && same(current.revision, pin);
  if (state === "enabled") { if (!matches) fail(); return { state, target: pin }; }
  const reason = literal(data.reason, ["INSTALLATION_CHANGED", "NOT_INSTALLED", "FACTORY_UNAVAILABLE"]);
  if ((reason === "NOT_INSTALLED" && current.state !== "not_installed")
    || (reason === "INSTALLATION_CHANGED" && (matches || current.state === "not_installed"))) fail();
  return { state, target: pin, reason };
}
function contribution(value: unknown, pin: PluginManagementTarget): PluginManagementUiContribution {
  const data = object(value, ["pluginId", "version", "panels", "slots", "appearance", "layout"]);
  if (data.pluginId !== pin.id || data.version !== pin.version) fail();
  const ids = new Set<string>();
  const uiId = (value: unknown): string => {
    const id = token(value, ID, 32); if (ids.has(id)) fail(); ids.add(id); return id;
  };
  const panels = array(data.panels, 4, (item): PluginUiPanel => {
    const panel = object(item, ["id", "title", "slot", "body"]);
    return { id: uiId(panel.id), title: text(panel.title, 80), slot: literal(panel.slot, ["sidebar", "details"]), body: text(panel.body, 2_048) };
  });
  const slots = array(data.slots, 4, (item): PluginUiSlot => {
    const slot = object(item, ["id", "slot", "text"]);
    return { id: uiId(slot.id), slot: literal(slot.slot, ["header", "status"]), text: text(slot.text, 256) };
  });
  const a = object(data.appearance); const l = object(data.layout);
  const appearanceState = literal(a.state, ["none", "supported", "unsupported"]);
  const layoutState = literal(l.state, ["none", "supported", "unsupported"]);
  exact(a, appearanceState === "none" ? ["state"] : appearanceState === "supported" ? ["state", "theme"] : ["state", "reason"]);
  exact(l, layoutState === "none" ? ["state"] : layoutState === "supported" ? ["state", "preset"] : ["state", "reason"]);
  const appearance: PluginManagementUiContribution["appearance"] = appearanceState === "none" ? { state: "none" }
    : appearanceState === "supported" ? { state: "supported", theme: literal(a.theme, THEME_IDS) }
      : { state: "unsupported", reason: literal(a.reason, ["ACCENT_NOT_SUPPORTED"]) };
  const layout: PluginManagementUiContribution["layout"] = layoutState === "none" ? { state: "none" }
    : layoutState === "supported" ? { state: "supported", preset: literal(l.preset, LAYOUT_PRESETS.filter((preset) => preset !== "custom")) }
      : { state: "unsupported", reason: literal(l.reason, ["SPLIT_NOT_SUPPORTED"]) };
  return bounded({ pluginId: pin.id, version: pin.version, panels, slots, appearance, layout }, PLUGIN_MANAGEMENT_MAX_UI_BYTES);
}
function ui(value: unknown, current: PluginManagementInstalledState): PluginManagementUiState {
  const data = object(value); const state = literal(data.state, ["none", "visible", "unavailable"]);
  if (state === "none") { exact(data, ["state"]); return { state }; }
  if (state === "unavailable") { exact(data, ["state", "reason"]); return { state, reason: literal(data.reason, ["INVALID_UI", "UNAVAILABLE"]) }; }
  exact(data, ["state", "target", "contribution"]);
  const pin = target(data.target);
  if (current.state !== "installed_unchanged" || !same(pin, current.revision)) fail();
  return { state, target: pin, contribution: contribution(data.contribution, pin) };
}
function entry(value: unknown, generation: PluginEnablementRevision): PluginManagementEntry {
  const data = object(value, ["target", "sourceState", "installed", "enablement", "ui"]);
  const pin = target(data.target); const current = installed(data.installed, pin);
  return { target: pin, sourceState: literal(data.sourceState, ["available", "unavailable"]), installed: current,
    enablement: enablement(data.enablement, pin, current, generation), ui: ui(data.ui, current) };
}
function inventory(value: unknown, generation: PluginEnablementRevision): PluginManagementEntry[] {
  const identities = new Set<string>(); const states = new Map<string, string>();
  return array(value, PLUGIN_MANAGEMENT_MAX_ENTRIES, (item) => {
    const parsed = entry(item, generation); const key = `${parsed.target.id}/${parsed.target.version}`;
    if (identities.has(key)) fail(); identities.add(key);
    const state = JSON.stringify([parsed.installed, parsed.enablement, parsed.ui]);
    const previous = states.get(parsed.target.id);
    if (previous !== undefined && previous !== state) fail();
    states.set(parsed.target.id, state);
    if (states.size > 32) fail(); // Existing PluginRegistry capacity, not a second runtime limit.
    return parsed;
  });
}
function manifest(value: unknown, pin: PluginManagementTarget): PluginManifest {
  const data = object(value, ["apiVersion", "id", "version", "name", "capabilities"]);
  if (data.apiVersion !== 1 || data.id !== pin.id || data.version !== pin.version) fail();
  const capabilities = array(data.capabilities, 1, (item) => literal(item, ["tools"]));
  if (capabilities.length !== 1) fail();
  return { apiVersion: 1, id: pin.id, version: pin.version, name: text(data.name, 128), capabilities: ["tools"] };
}

/** Correlate each reply with the original request. Host byte/factory checks and renderer
 * session/profile/navigation-generation checks are still independently mandatory.
 */
export function validatePluginManagementResult(value: unknown, request: PluginManagementRequest): PluginManagementResult {
  const admitted = validatePluginManagementRequest(request); const data = object(value);
  if (data.ok === false) {
    exact(data, ["ok", "error"]); const error = object(data.error, ["code"]);
    return { ok: false, error: { code: literal(error.code, PLUGIN_MANAGEMENT_ERROR_CODES) } };
  }
  if (data.ok !== true || data.action !== admitted.action) fail();
  const selectedScope = scope(data.scope); const generation = revision(data.enablementRevision);
  let result: PluginManagementResult;
  if (admitted.action === "list") {
    exact(data, ["ok", "action", "scope", "source", "enablementRevision", "entries"]);
    result = { ok: true, action: "list", scope: selectedScope, source: source(data.source),
      enablementRevision: generation, entries: inventory(data.entries, generation) };
  } else if (admitted.action === "show") {
    exact(data, ["ok", "action", "scope", "enablementRevision", "entry", "manifest"]);
    const selected = entry(data.entry, generation);
    if (selected.sourceState !== "available" || selected.target.source !== admitted.source
      || selected.target.id !== admitted.id || selected.target.version !== admitted.version) fail();
    result = { ok: true, action: "show", scope: selectedScope, enablementRevision: generation,
      entry: selected, manifest: manifest(data.manifest, selected.target) };
  } else {
    exact(data, ["ok", "action", "scope", "target", "previous", "current", "previousEnabled", "currentEnabled", "enablementRevision"]);
    const pin = target(data.target); const previous = nullableTarget(data.previous); const current = nullableTarget(data.current);
    const previousEnabled = nullableTarget(data.previousEnabled); const currentEnabled = nullableTarget(data.currentEnabled);
    if (!same(pin, admitted.target) || !same(previous, admitted.expectedInstalled) || !same(previousEnabled, admitted.expectedEnabled)
      || !same(current, admitted.action === "remove" ? null : admitted.target)
      || !same(currentEnabled, admitted.action === "enable" ? admitted.target : null)
      || generation === null || generation === admitted.expectedEnablementRevision) fail();
    result = { ok: true, action: admitted.action, scope: selectedScope, target: pin, previous, current,
      previousEnabled, currentEnabled, enablementRevision: generation };
  }
  return bounded(result, PLUGIN_MANAGEMENT_MAX_RESULT_BYTES);
}
