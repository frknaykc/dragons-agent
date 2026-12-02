import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { prefixSessionLease, snapshotSessionOwner, type DragonsSession, type SessionMessage, type SessionStore } from "../session-store.js";
import { snapshotDirectoryBinding, type SnapshotPublicationHooks, type SnapshotSource } from "../session-snapshot-owner.js";
import { redactStoredTextWithAccounting } from "../runtime-redaction.js";
import { SessionSnapshotContractError, validateSessionSnapshotHistory, SESSION_SNAPSHOT_MAX_MESSAGES,
  SESSION_SNAPSHOT_MAX_MESSAGE_CHARS, SESSION_SNAPSHOT_MAX_HISTORY_CHARS, SESSION_SNAPSHOT_MAX_HISTORY_BYTES,
  type SessionSnapshotHistory } from "../session-snapshot-contracts.js";
import { validateChatMessagePresentation, validateChatPrefixBranchRequest, validateChatPrefixBranchResult,
  type ChatMessagePresentation, type ChatPrefixPreview, type ChatPrefixBranchRequest, type ChatPrefixBranchResult, type ChatPrefixErrorCode } from "../chat-presentation-contracts.js";

export type ChatPrefixAuthority = {
  /** Host-issued UUID generation, never a renderer-selected identity. */
  attachment(): { sessionId: string; lifecycle: string } | undefined;
  guard(signal?: AbortSignal): Promise<void>;
};
export type { ChatPrefixPreview } from "../chat-presentation-contracts.js";
class PrefixError extends Error { constructor(readonly code: ChatPrefixErrorCode) { super(code); } }
function fail(code: ChatPrefixErrorCode): never { throw new PrefixError(code); }
const marker = (row: SessionMessage): boolean => row.content === "[Earlier conversation compacted; retained recent messages below.]";
export function messagePresentation(row: SessionMessage): ChatMessagePresentation {
  const branch = { state: "unavailable" as const, reason: marker(row) ? "compacted" as const : "unavailable" as const };
  if (marker(row)) return { time: null, branch };
  try { return validateChatMessagePresentation({ time: { at: row.createdAt, provenance: row.timeProvenance ?? "legacy_completion" }, branch }, row.role); }
  catch { return { time: null, branch }; }
}
/** Only the inclusive saved prefix is transformed. Never inspect later rows for context. */
function history(source: SnapshotSource, end: number, capturedAt: string): SessionSnapshotHistory {
  const rows = source.session.messages.slice(0, end + 1).map(row => {
    const redacted = redactStoredTextWithAccounting(row.content); let removed = redacted.removedBytes;
    const content = redacted.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\uD800-\uDFFF\u202a-\u202e\u2066-\u2069]/gu, point => { removed += Buffer.byteLength(point); return ""; });
    return { role: row.role, content, removed };
  });
  const messages: SessionSnapshotHistory["messages"] = [];
  let chars = SESSION_SNAPSHOT_MAX_HISTORY_CHARS; let bytes = SESSION_SNAPSHOT_MAX_HISTORY_BYTES; let retained = 0; let truncatedMessages = 0;
  for (let index = rows.length - 1; index >= 0 && messages.length < SESSION_SNAPSHOT_MAX_MESSAGES && chars > 0 && bytes > 0; index--) {
    const row = rows[index]!; let content = ""; let size = 0;
    for (const point of row.content) {
      const length = Buffer.byteLength(point);
      if (content.length + point.length > Math.min(chars, SESSION_SNAPSHOT_MAX_MESSAGE_CHARS) || size + length > bytes) break;
      content += point; size += length;
    }
    if (content !== row.content) truncatedMessages++;
    messages.unshift({ role: row.role, content }); chars -= content.length; bytes -= size; retained += size;
  }
  const updated = source.session.updatedAt;
  const sourceUpdatedAt = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(updated)
    && Number.isFinite(Date.parse(updated)) && new Date(updated).toISOString() === updated && updated <= capturedAt ? updated : null;
  const omittedTextBytes = rows.reduce((sum, row) => sum + row.removed + Buffer.byteLength(row.content), 0) - retained;
  if (omittedTextBytes > 1_048_576) fail("CAPACITY");
  return validateSessionSnapshotHistory({ version: 1, sourceId: source.session.id, sourceDigest: source.digest, capturedAt, sourceUpdatedAt,
    messages, omittedMessages: rows.length - messages.length, truncatedMessages, omittedTextBytes, contextBudgetChars: 16000 });
}
const counters = (value: SessionSnapshotHistory) => ({ omittedMessages: value.omittedMessages, truncatedMessages: value.truncatedMessages, omittedTextBytes: value.omittedTextBytes });

/** One service per bridge. No model calls, resume, automatic send, or target deletion.
 * At most 128 operation receipts for its lifetime; fail closed instead of evicting retry evidence. */
export function createChatPrefixService(options: { store: SessionStore; workspace: string; profileDirectory?: string;
  authority: ChatPrefixAuthority; publication?: SnapshotPublicationHooks; open(): boolean }) {
  const owner = snapshotSessionOwner(options.store); const lease = prefixSessionLease(options.store);
  const workspace = resolve(options.workspace);
  let closed = false;
  let inspected: { lifecycle: string; source: SnapshotSource; scope: string; locators: Map<string, number> } | undefined;
  const receipts = new Map<string, { key: string; result: Promise<ChatPrefixBranchResult> }>();
  const consumed = new Set<string>();
  const pending = new Set<string>();
  function attachment() {
    if (closed || !options.open()) fail("CLOSED");
    return options.authority.attachment() ?? fail("STALE_SESSION");
  }
  async function scope(check: () => void) {
    if (!options.profileDirectory) fail("UNAVAILABLE");
    return JSON.stringify([await snapshotDirectoryBinding(workspace, check), await snapshotDirectoryBinding(resolve(options.profileDirectory), check)]);
  }
  async function inspect(id: string) {
    const attached = attachment();
    if (id !== attached.sessionId || !owner || !lease) fail("UNAVAILABLE");
    const check = () => { const current = attachment(); if (current.sessionId !== id || current.lifecycle !== attached.lifecycle) fail("STALE_SESSION"); };
    const initialScope = await scope(check);
    const source = await owner.read(id, check);
    if (source.session.workingDirectory !== workspace) fail("UNAVAILABLE");
    if (await scope(check) !== initialScope) fail("STALE_SOURCE"); check();
    // Retain only locators for the last 80 saved rows. A display index is never authority.
    const previous = inspected;
    const locators = previous?.lifecycle === attached.lifecycle && previous.source.digest === source.digest ? previous.locators : new Map<string, number>();
    const start = Math.max(0, source.session.messages.length - 80);
    const metadata = source.session.messages.slice(start).map((row, offset) => {
      const presentation = messagePresentation(row);
      if (marker(row)) return { presentation };
      const index = start + offset;
      let locator = [...locators].find(([, saved]) => saved === index)?.[0];
      if (!row.id && !locator) { locator = randomUUID(); locators.set(locator, index); }
      const binding = { ...attached, sourceId: id, sourceRevision: source.digest,
        boundary: row.id ? { kind: "message" as const, messageId: row.id } : { kind: "legacy" as const, locator: locator! } };
      const boundedHistory = history(source, index, new Date().toISOString());
      return { presentation: validateChatMessagePresentation({ ...presentation, branch: { state: "available", binding } }, row.role),
        prefixPreview: { ...counters(boundedHistory), importedHistoryExcluded: source.session.snapshotHistory !== undefined } satisfies ChatPrefixPreview };
    });
    check(); inspected = { lifecycle: attached.lifecycle, source, scope: initialScope, locators };
    return { session: source.session, metadata };
  }
  async function publish(request: ChatPrefixBranchRequest, signal?: AbortSignal): Promise<ChatPrefixBranchResult> {
    const base = { version: 1 as const, requestId: request.requestId, expected: request.expected };
    let release: (() => Promise<void>) | undefined;
    try {
      const check = () => {
        const attached = attachment();
        if (signal?.aborted) fail("CANCELLED");
        if (attached.sessionId !== request.expected.sessionId || attached.lifecycle !== request.expected.lifecycle) fail("STALE_SESSION");
      };
      check(); if (!owner || !lease) fail("UNAVAILABLE");
      const saved = inspected;
      if (!saved || saved.lifecycle !== request.expected.lifecycle) fail("BOUNDARY_UNAVAILABLE");
      if (saved.source.digest !== request.expected.sourceRevision) fail("STALE_SOURCE");
      const verify = async () => {
        check();
        if (await scope(check) !== saved.scope) fail("STALE_SOURCE");
        const current = await owner.read(request.expected.sourceId, check); check();
        if (current.digest !== saved.source.digest || current.stamp !== saved.source.stamp || current.binding !== saved.source.binding
          || current.session.workingDirectory !== workspace) fail("STALE_SOURCE");
        await options.authority.guard(signal); check();
      };
      // Revalidate roots before any lock write; then revalidate under both store fences.
      await verify();
      try { release = await lease(request.expected.sourceId); } catch { fail("BUSY"); }
      await verify();
      const boundary = request.expected.boundary;
      const index = boundary.kind === "legacy" ? saved.locators.get(boundary.locator)
        : saved.source.session.messages.findIndex(row => row.id === boundary.messageId);
      if (index === undefined || index < 0 || marker(saved.source.session.messages[index]!)) fail("BOUNDARY_UNAVAILABLE");
      const createdAt = new Date().toISOString(); const snapshotHistory = history(saved.source, index, createdAt);
      const target: DragonsSession = { version: 1, id: randomUUID(), createdAt, updatedAt: createdAt, workingDirectory: workspace,
        provider: saved.source.session.provider, model: saved.source.session.model, messages: [], snapshotHistory };
      const success = validateChatPrefixBranchResult({ ...base, ok: true, targetId: target.id, createdAt,
        sourcePreserved: true, runStarted: false, durability: "confirmed", history: counters(snapshotHistory) }, request);
      // Reserve the exact boundary before publication; an uncertain receipt can never authorize another target.
      consumed.add(JSON.stringify(request.expected));
      const outcome = await owner.publish(target, saved.source.binding, check, verify, options.publication);
      if (outcome === "unknown") return { ...base, ok: false, code: "COMMIT_UNKNOWN", targetId: target.id };
      return { ...success, durability: outcome } as ChatPrefixBranchResult;
    } catch (error) {
      const code: ChatPrefixErrorCode = error instanceof PrefixError ? error.code
        : error instanceof SessionSnapshotContractError && ["CLOSED", "CANCELLED", "BUSY", "STALE_SESSION", "OVERSIZED_SOURCE", "CONFLICT", "CAPACITY"].includes(error.code)
          ? error.code as ChatPrefixErrorCode : (error as NodeJS.ErrnoException).code === "ENOENT" ? "UNAVAILABLE" : "IO_ERROR";
      return { ...base, ok: false, code };
    } finally { try { await release?.(); } catch { /* Never rewrite a publication receipt. */ } }
  }
  function execute(value: unknown, signal?: AbortSignal): Promise<ChatPrefixBranchResult> {
    const request = validateChatPrefixBranchRequest(value); const key = JSON.stringify(request);
    const failure = (code: ChatPrefixErrorCode) => Promise.resolve<ChatPrefixBranchResult>({ version: 1, requestId: request.requestId, expected: request.expected, ok: false, code });
    const cached = receipts.get(request.requestId);
    if (cached) return cached.key === key ? cached.result.then(result => structuredClone(result)) : failure("CONFLICT");
    if (receipts.size >= 128) return failure("CAPACITY");
    const boundaryKey = JSON.stringify(request.expected);
    if (consumed.has(boundaryKey) || pending.has(boundaryKey)) return failure("CONFLICT");
    pending.add(boundaryKey);
    const result = publish(request, signal).then(result => validateChatPrefixBranchResult(result, request)).finally(() => pending.delete(boundaryKey));
    receipts.set(request.requestId, { key, result });
    return result.then(result => structuredClone(result));
  }
  return { inspect, execute, close() { closed = true; inspected = undefined; } };
}
export type ChatPrefixService = ReturnType<typeof createChatPrefixService>;
