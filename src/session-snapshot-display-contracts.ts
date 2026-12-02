/** Browser-safe presentation contracts. No file reads, redaction, IPC admission or authority.
 * The owned transcript service emits this extension; renderer adoption is separate. */
export const DESKTOP_SNAPSHOT_DISPLAY_MAX_BYTES = 65_536;
/** JSON UTF-8 bytes of the entire transcript value, excluding the bridge reply wrapper.
 * Backend projection must enforce this in addition to existing per-section limits. */
export const DESKTOP_TRANSCRIPT_MAX_RESULT_BYTES = 524_288;
export type DesktopSnapshotDisplay = {
  version: 1;
  targetId: string;
  history: { state: "absent" } | {
    state: "present";
    sourceId: string;
    capturedAt: string;
    sourceUpdatedAt: string | null;
    /** Shared formatter output over a redacted copy; literal text, never HTML/Markdown. */
    text: string;
    /** Public redaction/sanitization changed any stored row; not a secret-detection guarantee. */
    displayAdjusted: boolean;
    sourceOmissions: { omittedMessages: number; truncatedMessages: number; omittedTextBytes: number };
    formatOmissions: { omittedMessages: number; truncatedMessages: number; omittedTextChars: number };
  };
};
/** Older-peer compatibility only: missing extension means UNKNOWN, never history absent.
 * Every successful current owned transcript emits this field. */
export type DesktopTranscriptSnapshotExtension = { snapshotDisplay?: DesktopSnapshotDisplay };

function fail(): never { throw new Error("Invalid Desktop snapshot display."); }
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail();
  const own = Reflect.ownKeys(value);
  if (own.length !== keys.length || own.some(key => typeof key !== "string" || !keys.includes(key))) fail();
  const copy: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !("value" in descriptor)) fail();
    copy[key] = descriptor.value;
  }
  return copy;
}
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) fail();
  return value;
}
function count(value: unknown, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) fail();
  return value;
}
function timestamp(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) fail();
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) fail();
  return value;
}
/** Structural validation only. expectedTargetId is the original read target, not a permission.
 * Caller must independently match request/lifecycle epochs, including same-ID reattachment. */
export function validateDesktopSnapshotDisplay(value: unknown, expectedTargetId: string): DesktopSnapshotDisplay {
  const data = object(value, ["version", "targetId", "history"]);
  const targetId = id(data.targetId);
  if (data.version !== 1 || targetId !== id(expectedTargetId)) fail();
  // Inspect the discriminant through its descriptor without invoking caller getters.
  if (!data.history || typeof data.history !== "object") fail();
  const state = Object.getOwnPropertyDescriptor(data.history, "state");
  if (!state?.enumerable || !("value" in state)) fail();
  let history: DesktopSnapshotDisplay["history"];
  if (state.value === "absent") {
    object(data.history, ["state"]);
    history = { state: "absent" };
  } else if (state.value === "present") {
    const h = object(data.history, ["state", "sourceId", "capturedAt", "sourceUpdatedAt", "text", "displayAdjusted", "sourceOmissions", "formatOmissions"]);
    if (typeof h.text !== "string" || !h.text.length || h.text.length > 16_000
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\uD800-\uDFFF\u202a-\u202e\u2066-\u2069]/u.test(h.text)
      || typeof h.displayAdjusted !== "boolean") fail();
    const source = object(h.sourceOmissions, ["omittedMessages", "truncatedMessages", "omittedTextBytes"]);
    const format = object(h.formatOmissions, ["omittedMessages", "truncatedMessages", "omittedTextChars"]);
    history = { state: "present", sourceId: id(h.sourceId), capturedAt: timestamp(h.capturedAt),
      sourceUpdatedAt: h.sourceUpdatedAt === null ? null : timestamp(h.sourceUpdatedAt),
      text: h.text, displayAdjusted: h.displayAdjusted,
      sourceOmissions: { omittedMessages: count(source.omittedMessages, 1_048_576),
        truncatedMessages: count(source.truncatedMessages, 40), omittedTextBytes: count(source.omittedTextBytes, 1_048_576) },
      formatOmissions: { omittedMessages: count(format.omittedMessages, 40),
        truncatedMessages: count(format.truncatedMessages, 40), omittedTextChars: count(format.omittedTextChars, 12_000) } };
  } else fail();
  if (history.state === "present") {
    if (history.sourceUpdatedAt !== null && history.sourceUpdatedAt > history.capturedAt) fail();
    if (history.sourceOmissions.truncatedMessages > 0 && history.sourceOmissions.omittedTextBytes === 0) fail();
    if (history.formatOmissions.omittedMessages + history.formatOmissions.truncatedMessages > 40
      || (history.formatOmissions.truncatedMessages > 0 && history.formatOmissions.omittedTextChars === 0)) fail();
  }
  const result: DesktopSnapshotDisplay = { version: 1, targetId, history };
  if (new TextEncoder().encode(JSON.stringify(result)).length > DESKTOP_SNAPSHOT_DISPLAY_MAX_BYTES) fail();
  return result;
}
