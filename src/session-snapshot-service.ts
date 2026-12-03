import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { isSessionId, snapshotSessionOwner, type DragonsSession, type SessionStore } from "./session-store.js";
import { redactStoredTextWithAccounting } from "./runtime-redaction.js";
import { snapshotDigest, snapshotDirectoryBinding, type SnapshotPublicationHooks, type SnapshotSource } from "./session-snapshot-owner.js";
import {
  SessionSnapshotContractError, validateSessionSnapshotRequest, validateSessionSnapshotResult,
  SESSION_SNAPSHOT_MAX_PENDING_PINS, SESSION_SNAPSHOT_MAX_RESULT_BYTES, SESSION_SNAPSHOT_PIN_TTL_MS,
  SESSION_SNAPSHOT_WARNINGS, SESSION_SNAPSHOT_MAX_MESSAGES, SESSION_SNAPSHOT_MAX_MESSAGE_CHARS,
  SESSION_SNAPSHOT_MAX_HISTORY_CHARS, SESSION_SNAPSHOT_MAX_HISTORY_BYTES,
  SESSION_SNAPSHOT_MAX_SOURCE_BYTES,
  type SessionSnapshotHistory, type SessionSnapshotPreview, type SessionSnapshotResult,
  type SessionSnapshotSelection, type SessionSnapshotErrorCode,
} from "./session-snapshot-contracts.js";

/** Host-only composition, never renderer supplied. A new identity object is required for
 * every caller/attachment epoch, even when reattaching the same session. */
export type SessionSnapshotServiceOptions = {
  store: SessionStore; workspace: string; profileDirectory: string;
  identity(): object | undefined;
  /** Null input requests the current host default, never source inheritance. Null output denies. */
  resolveSelection(selection: SessionSnapshotSelection | null, signal?: AbortSignal): Promise<SessionSnapshotSelection | null>;
  /** Reserve actual host foreground admission; no source lease. Keep current() true only
   * while caller/attachment/idle ownership and selection-policy epoch are held.
   * Always released by the service; asynchronous adapters must honor the supplied signal. */
  admit(signal?: AbortSignal): Promise<{ current(): boolean; release(): void } | null>;
  now?: () => number; monotonicNow?: () => number; createTargetId?: () => string;
  publication?: SnapshotPublicationHooks;
};
type Cached = {
  preview: SessionSnapshotPreview; sourceId: string; stamp: string; root: string;
  scope: string; identity: object; wall: number; monotonic: number;
};
function fail(code: SessionSnapshotErrorCode): never { throw new SessionSnapshotContractError(code); }
const equal = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const sameSelection = (a: SessionSnapshotSelection, b: SessionSnapshotSelection): boolean => a.provider === b.provider && a.model === b.model;
function cleanWithAccounting(value: string): { content: string; removedBytes: number } {
  const redacted = redactStoredTextWithAccounting(value); let removedBytes = redacted.removedBytes;
  const content = redacted.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\uD800-\uDFFF\u202a-\u202e\u2066-\u2069]/gu, character => {
    removedBytes += Buffer.byteLength(character); return "";
  });
  return { content, removedBytes };
}
const clean = (value: string): string => cleanWithAccounting(value).content;
function prefix(value: string, chars: number, bytes = Infinity): string {
  let result = ""; let size = 0;
  for (const point of value) {
    const n = Buffer.byteLength(point);
    if (result.length + point.length > chars || size + n > bytes) break;
    result += point; size += n;
  }
  return result;
}
function transformed(source: SnapshotSource, capturedAt: string): Pick<SessionSnapshotPreview, "history" | "presentation"> {
  const rows = source.session.messages.map(message => ({ role: message.role, ...cleanWithAccounting(message.content) }));
  const messages: SessionSnapshotHistory["messages"] = [];
  let chars = SESSION_SNAPSHOT_MAX_HISTORY_CHARS; let bytes = SESSION_SNAPSHOT_MAX_HISTORY_BYTES;
  let truncatedMessages = 0; let retainedBytes = 0;
  // Newest bounded messages; preserve chronological order and exact transformed-byte accounting.
  for (let index = rows.length - 1; index >= 0 && messages.length < SESSION_SNAPSHOT_MAX_MESSAGES; index--) {
    const row = rows[index]!;
    if (chars === 0 || bytes === 0) break;
    const content = prefix(row.content, Math.min(chars, SESSION_SNAPSHOT_MAX_MESSAGE_CHARS), bytes);
    if (content !== row.content) truncatedMessages++;
    const n = Buffer.byteLength(content); chars -= content.length; bytes -= n; retainedBytes += n;
    messages.unshift({ role: row.role, content });
  }
  const updated = source.session.updatedAt;
  const sourceUpdatedAt = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(updated)
    && Number.isFinite(Date.parse(updated)) && new Date(updated).toISOString() === updated && updated <= capturedAt ? updated : null;
  const title = prefix(clean(source.session.desktop?.title ?? "").replace(/[\p{C}]/gu, ""), 100);
  const tags = [...new Set((source.session.desktop?.tags ?? []).map(clean).filter(tag => /^[\p{L}\p{N}_-]{1,24}$/u.test(tag)))].slice(0, 8);
  return { history: {
    version: 1, sourceId: source.session.id, sourceDigest: source.digest, capturedAt, sourceUpdatedAt,
    messages, omittedMessages: rows.length - messages.length, truncatedMessages,
    // Stage accounting: redacted source bytes + removed controls + transformed bytes
    // dropped by budgets (including whole rows). Never count original row bytes again.
    omittedTextBytes: rows.reduce((n, row) => n + row.removedBytes + Buffer.byteLength(row.content), 0) - retainedBytes, contextBudgetChars: 16000,
  }, presentation: { title, tags } };
}

/** Explicit host service only. No IPC/CLI/runtime registration or provider execution. */
export function createSessionSnapshotService(options: SessionSnapshotServiceOptions) {
  const owner = snapshotSessionOwner(options.store);
  const workspace = resolve(options.workspace); const profile = resolve(options.profileDirectory);
  const now = options.now ?? Date.now; const monotonic = options.monotonicNow ?? (() => performance.now());
  const generation = randomUUID(); const pins = new Map<string, Cached | null>();
  let closed = false; let epoch = options.identity(); let revision = 0;
  const invalidate = (): void => { pins.clear(); revision++; epoch = options.identity(); };
  const current = (): object => {
    if (closed) fail("CLOSED");
    const identity = options.identity();
    if (identity !== epoch) { pins.clear(); revision++; epoch = identity; }
    if (!identity) fail("STALE_SESSION");
    return identity;
  };
  const expired = (pin: Cached): boolean => now() < pin.wall || monotonic() < pin.monotonic
    || now() - pin.wall >= SESSION_SNAPSHOT_PIN_TTL_MS || monotonic() - pin.monotonic >= SESSION_SNAPSHOT_PIN_TTL_MS;
  async function scope(check: () => void): Promise<string> {
    const workspaceIdentity = await snapshotDirectoryBinding(workspace, check);
    const profileIdentity = await snapshotDirectoryBinding(profile, check);
    return JSON.stringify([workspaceIdentity, profileIdentity]);
  }
  async function execute(value: unknown, signal?: AbortSignal): Promise<SessionSnapshotResult> {
    const request = validateSessionSnapshotRequest(value);
    // Consume synchronously before the first await, including admission/permission lookup.
    const cached = request.action === "fork" ? pins.get(request.expected.snapshot) : undefined;
    if (request.action === "fork") pins.delete(request.expected.snapshot);
    let reservation: string | undefined;
    let admission: Awaited<ReturnType<typeof options.admit>> | undefined;
    try {
      const identity = current(); const admittedRevision = revision;
      const check = (): void => {
        if (signal?.aborted) fail("CANCELLED");
        if (current() !== identity || revision !== admittedRevision) fail("STALE_SESSION");
        if (cached && expired(cached)) fail("EXPIRED");
        if (admission && !admission.current()) fail("BUSY");
      };
      check(); if (!owner) fail("UNAVAILABLE");
      if (request.action === "preview") {
        for (const [id, pin] of pins) if (pin && expired(pin)) pins.delete(id);
        if (pins.size >= SESSION_SNAPSHOT_MAX_PENDING_PINS) fail("CAPACITY");
        reservation = randomUUID(); pins.set(reservation, null); // Pending inspections count too.
        const initialScope = await scope(check); check();
        const source = await owner.read(request.sourceId, check); check();
        if (source.session.workingDirectory !== workspace) fail("NOT_FOUND");
        const resolved = await options.resolveSelection(request.selection, signal); check();
        if (!resolved || (request.selection && !sameSelection(resolved, request.selection))) fail("SELECTION_UNAVAILABLE");
        const selection = { provider: resolved.provider, model: resolved.model };
        if (await scope(check) !== initialScope) fail("CONFLICT"); check();
        const wall = now(); const tick = monotonic(); const capturedAt = new Date(wall).toISOString();
        const bindingDigest = snapshotDigest(JSON.stringify(["dragons.snapshot.v1", source.session.id,
          workspace, profile, initialScope, source.binding, source.stamp, source.digest, selection]));
        const preview: SessionSnapshotPreview = {
          pin: { generation, snapshot: reservation, sourceDigest: source.digest, bindingDigest },
          expiresAt: new Date(wall + SESSION_SNAPSHOT_PIN_TTL_MS).toISOString(), selection,
          ...transformed(source, capturedAt), warnings: [...SESSION_SNAPSHOT_WARNINGS],
        };
        // Redaction can expand short credential-shaped values. Do not lie about omissions
        // or silently change the API's counter bound when the transformed total exceeds it.
        if (preview.history.omittedTextBytes > SESSION_SNAPSHOT_MAX_SOURCE_BYTES) fail("CAPACITY");
        const result = validateSessionSnapshotResult({ ok: true, action: "preview", sourceId: request.sourceId, preview }, request);
        const entry: Cached = { preview, sourceId: request.sourceId, stamp: source.stamp, root: source.binding,
          scope: initialScope, identity, wall, monotonic: tick };
        if (Buffer.byteLength(JSON.stringify({ ...entry, identity: undefined })) > SESSION_SNAPSHOT_MAX_RESULT_BYTES) fail("CAPACITY");
        check(); pins.set(reservation, entry); reservation = undefined;
        return result; // Validator returns detached DTOs, never mutable cache references.
      }
      if (!cached || cached.identity !== identity || cached.sourceId !== request.sourceId
        || !equal(cached.preview.pin, request.expected)) fail("PIN_UNAVAILABLE");
      if (expired(cached)) fail("EXPIRED");
      if (!equal(cached.preview.selection, request.selection)) fail("SELECTION_UNAVAILABLE");
      admission = await options.admit(signal); check(); if (!admission) fail("BUSY");
      const selection = await options.resolveSelection(request.selection, signal); check();
      if (!selection || !sameSelection(selection, request.selection)) fail("SELECTION_UNAVAILABLE");
      const verify = async (): Promise<void> => {
        check(); if (expired(cached)) fail("EXPIRED");
        const permitted = await options.resolveSelection(request.selection, signal); check();
        if (!permitted || !sameSelection(permitted, request.selection)) fail("SELECTION_UNAVAILABLE");
        if (await scope(check) !== cached.scope) fail("CONFLICT"); check();
        const source = await owner.read(request.sourceId, check); check();
        if (source.binding !== cached.root || source.stamp !== cached.stamp || source.digest !== cached.preview.pin.sourceDigest
          || source.session.workingDirectory !== workspace) fail("CONFLICT");
      };
      await verify(); check();
      const id = (options.createTargetId ?? randomUUID)();
      if (!isSessionId(id) || id === request.sourceId) fail("UNAVAILABLE");
      const createdAt = new Date(now()).toISOString();
      // Explicit allowlist. No source continuation, tool state, skills, plan, learning or nested history.
      const target: DragonsSession = {
        version: 1, id, createdAt, updatedAt: createdAt, workingDirectory: workspace,
        provider: request.selection.provider, model: request.selection.model, messages: [],
        desktop: { title: cached.preview.presentation.title, tags: [...cached.preview.presentation.tags] },
        snapshotHistory: structuredClone(cached.preview.history),
      };
      const success = validateSessionSnapshotResult({ ok: true, action: "fork", sourceId: request.sourceId,
        expected: request.expected, committed: true, target: { id, selection: request.selection, createdAt }, sourcePreserved: true,
        runStarted: false, durability: "confirmed" }, request);
      if (!success.ok || success.action !== "fork") fail("UNAVAILABLE");
      const outcome = await owner.publish(target, cached.root, check, verify, options.publication);
      if (outcome === "unknown") return { ok: false, action: "fork", sourceId: request.sourceId, code: "COMMIT_UNKNOWN", targetId: id };
      return { ...success, durability: outcome };
    } catch (error) {
      const code = error instanceof SessionSnapshotContractError ? error.code
        : (error as NodeJS.ErrnoException).code === "ENOENT" ? "NOT_FOUND" : "IO_ERROR";
      return { ok: false, action: request.action, sourceId: request.sourceId, code };
    } finally {
      if (reservation) pins.delete(reservation);
      try { admission?.release(); } catch { /* Never turn a known publication into an ordinary failure. */ }
    }
  }
  return Object.freeze({ execute, invalidate, close(): void { closed = true; pins.clear(); } });
}
