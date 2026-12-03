import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import {
  ChatPresentationContractError, CHAT_PREFIX_ERROR_CODES, CHAT_PATCH_UNAVAILABLE_REASONS,
  validateChatMessageBoundary, validateChatMessagePresentation, validateSessionMessageMetadata,
  validateSessionTitleChange, validateSessionTitleProvenance, sessionTitleMode,
  validateChatPrefixBranchRequest, validateDesktopChatPrefixBranchCommand, validateChatPrefixBranchResult,
  validateChatOperationProjection, validateChatOperationRetention,
  type ChatOperationProjection,
} from "../../dist/chat-presentation-contracts.js";

const id = (n: number): string => `${n.toString(16).padStart(8, "0")}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
const at = "2026-11-26T12:00:00.000Z";
const scope = { sessionId: id(1), lifecycle: id(2) };
const request = {
  version: 1 as const, requestId: id(3), confirmed: true as const,
  expected: { ...scope, sourceId: id(1), sourceRevision: "a".repeat(64), boundary: { kind: "message" as const, messageId: id(4) } },
};
const success = {
  version: 1, requestId: request.requestId, expected: request.expected, ok: true, targetId: id(5), createdAt: at,
  sourcePreserved: true, runStarted: false, durability: "confirmed", history: { omittedMessages: 0, truncatedMessages: 0, omittedTextBytes: 0 },
};
function invalid(fn: () => unknown): void { assert.throws(fn, ChatPresentationContractError); }

function operation(): ChatOperationProjection {
  return { version: 1, ...scope, runId: id(6), operationId: id(7), completion: "success", changes: {
    state: "available", receiptId: id(8), omittedFiles: 0, uncertainPaths: false,
    files: [{ path: "src/örnek.ts", change: "modified", patch: {
      state: "available", truncated: false, omittedRows: 0, counts: { scope: "complete", added: 1, deleted: 1 },
      hunks: [{ oldStart: 1, newStart: 1, rows: [
        { kind: "context", text: "context" }, { kind: "deleted", text: "old" }, { kind: "added", text: "\tnew 😀" },
      ] }],
    } }],
  } };
}
function available() {
  const value = operation();
  assert.equal(value.changes.state, "available");
  const changes = value.changes;
  const file = changes.files[0]!;
  assert.equal(file.patch.state, "available");
  return { value, changes, file, patch: file.patch };
}

test("message metadata is optional, role-correct and never invents legacy times or boundaries", () => {
  assert.deepEqual(validateSessionMessageMetadata({}, "user", "legacy-invalid-date"), {});
  assert.deepEqual(validateSessionMessageMetadata({ id: id(4), timeProvenance: "host_submission" }, "user", at), { id: id(4), timeProvenance: "host_submission" });
  assert.deepEqual(validateSessionMessageMetadata({ timeProvenance: "host_completion" }, "assistant", at), { timeProvenance: "host_completion" });
  for (const date of ["invalid", "2026-02-30T12:00:00.000Z", "2026-11-26T15:00:00.000+03:00"]) {
    invalid(() => validateSessionMessageMetadata({ timeProvenance: "host_submission" }, "user", date));
  }
  invalid(() => validateSessionMessageMetadata({ timeProvenance: "host_completion" }, "user", at));
  invalid(() => validateSessionMessageMetadata({ timeProvenance: "host_submission" }, "assistant", at));
  invalid(() => validateSessionMessageMetadata({ id: undefined }, "user", at));
  invalid(() => validateSessionMessageMetadata({ approval: true }, "user", at));
  const legacy = { kind: "legacy", locator: id(9) };
  assert.deepEqual(validateChatMessageBoundary(legacy), legacy);
  invalid(() => validateChatMessageBoundary({ kind: "legacy", index: 79 }));
  invalid(() => validateChatMessageBoundary({ kind: "message", messageId: "compacted" }));
  for (const reason of ["unpersisted", "compacted", "unavailable"]) {
    const value = { time: null, branch: { state: "unavailable", reason } };
    assert.deepEqual(validateChatMessagePresentation(value, "user"), value);
  }
  const value = { time: { at, provenance: "legacy_completion" }, branch: { state: "available", binding: request.expected } };
  assert.deepEqual(validateChatMessagePresentation(value, "user"), value);
  invalid(() => validateChatMessagePresentation({ ...value, time: { at, provenance: "host_completion" } }, "user"));
});

test("title provenance protects legacy manual titles and makes reset explicit", () => {
  assert.equal(sessionTitleMode("Old custom title"), "manual");
  assert.equal(sessionTitleMode(""), "auto");
  assert.equal(sessionTitleMode("Topic", { kind: "auto", generatorVersion: 1 }), "auto");
  assert.deepEqual(validateSessionTitleChange({ mode: "auto" }), { mode: "auto" });
  assert.deepEqual(validateSessionTitleChange({ mode: "manual", title: "Türkçe konu" }), { mode: "manual", title: "Türkçe konu" });
  for (const title of ["", " leading", "trailing ", "x".repeat(101), "bad\u001btitle"]) invalid(() => validateSessionTitleChange({ mode: "manual", title }));
  for (const value of [{ kind: "auto" }, { kind: "auto", generatorVersion: 2 }, { kind: "manual", generatorVersion: 1 }, null]) invalid(() => validateSessionTitleProvenance(value));
  invalid(() => validateSessionTitleChange({ mode: "auto", title: "ignored" }));
});

test("prefix request/envelope is exact, confirmed, attached-source-bound and byte bounded", () => {
  assert.deepEqual(validateChatPrefixBranchRequest(request), request);
  const command = { type: "session_branch_prefix", sessionId: id(1), content: JSON.stringify(request) };
  assert.deepEqual(validateDesktopChatPrefixBranchCommand(command), command);
  for (const extra of ["messages", "continuation", "providerState", "destination", "approval", "authority"]) {
    invalid(() => validateChatPrefixBranchRequest({ ...request, [extra]: "not accepted" }));
    invalid(() => validateDesktopChatPrefixBranchCommand({ ...command, [extra]: true }));
  }
  for (const value of [null, [], { ...request, version: 2 }, { ...request, confirmed: false },
    { ...request, expected: { ...request.expected, sourceId: id(10) } },
    { ...request, expected: { ...request.expected, sourceRevision: "a".repeat(65) } },
    { ...request, expected: { ...request.expected, boundary: { kind: "legacy", locator: 0 } } }]) invalid(() => validateChatPrefixBranchRequest(value));
  invalid(() => validateDesktopChatPrefixBranchCommand({ ...command, sessionId: id(10) }));
  invalid(() => validateDesktopChatPrefixBranchCommand({ ...command, content: "{" }));
  invalid(() => validateDesktopChatPrefixBranchCommand({ ...command, content: command.content + " ".repeat(4096) }));
  invalid(() => validateDesktopChatPrefixBranchCommand({ ...command, content: "😀".repeat(1100) }));
});

test("prefix replies bind request, lifecycle and revision and distinguish publication uncertainty", () => {
  assert.deepEqual(validateChatPrefixBranchResult(success, request), success);
  for (const code of CHAT_PREFIX_ERROR_CODES) {
    const result = { version: 1, requestId: request.requestId, expected: request.expected, ok: false, code };
    assert.deepEqual(validateChatPrefixBranchResult(result, request), result);
  }
  const uncertain = { version: 1, requestId: request.requestId, expected: request.expected, ok: false, code: "COMMIT_UNKNOWN", targetId: id(5) };
  assert.deepEqual(validateChatPrefixBranchResult(uncertain, request), uncertain);
  assert.equal(validateChatPrefixBranchResult({ ...success, durability: "unconfirmed" }, request).ok, true);
  for (const value of [
    { ...success, requestId: id(10) }, { ...success, targetId: id(1) }, { ...success, sourcePreserved: false },
    { ...success, runStarted: true }, { ...success, continuation: {} }, { ...success, createdAt: "invalid" },
    { ...success, expected: { ...request.expected, lifecycle: id(10) } },
    { ...success, expected: { ...request.expected, sourceRevision: "b".repeat(64) } },
    { ...success, expected: { ...request.expected, boundary: { kind: "message", messageId: id(10) } } },
    { ...success, history: { ...success.history, omittedMessages: -1 } },
    { ...uncertain, targetId: id(1) }, { ...uncertain, targetId: undefined },
  ]) invalid(() => validateChatPrefixBranchResult(value, request));
});

test("operation projections retain typed rows and availability without treating arbitrary output as receipts", () => {
  assert.deepEqual(validateChatOperationProjection(operation(), scope), operation());
  for (const reason of CHAT_PATCH_UNAVAILABLE_REASONS) {
    const value = { ...operation(), changes: { state: "unavailable", reason } };
    assert.deepEqual(validateChatOperationProjection(value, scope), value);
    invalid(() => validateChatOperationProjection({ ...value, changes: { ...value.changes, output: "checkpoint: guessed" } }, scope));
  }
  const { value, changes, patch } = available();
  value.completion = "partial"; changes.uncertainPaths = true;
  patch.truncated = true; patch.omittedRows = null; patch.counts = { scope: "displayed", added: 1, deleted: 1 };
  assert.deepEqual(validateChatOperationProjection(value, scope), value);
  changes.uncertainPaths = false;
  invalid(() => validateChatOperationProjection(value, scope));
  invalid(() => validateChatOperationProjection({ ...operation(), completion: "denied" }, scope));
  invalid(() => validateChatOperationProjection({ ...operation(), lifecycle: id(10) }, scope));
  invalid(() => validateChatOperationProjection({ ...operation(), sessionId: id(10) }, scope));
  invalid(() => validateChatOperationProjection({ ...operation(), checkpoint: "raw" }, scope));
});

test("operation labels/rows/counts are inert and structurally consistent", () => {
  for (const path of ["/absolute", "../escape", "a/../b", "./a", "a//b", "C:/file", "a\\b", "", "x".repeat(513), "a\u202eb"]) {
    const { value, file } = available(); file.path = path;
    invalid(() => validateChatOperationProjection(value, scope));
  }
  for (const content of ["a\nb", "a\rb", "\u001b[31m", "\ud800", "\u202e"]) {
    const { value, patch } = available(); patch.hunks[0]!.rows[0]!.text = content;
    invalid(() => validateChatOperationProjection(value, scope));
  }
  const { value, patch } = available();
  patch.counts = { scope: "displayed", added: 2, deleted: 1 };
  invalid(() => validateChatOperationProjection(value, scope));
  patch.counts = { scope: "complete", added: 2, deleted: 1 };
  invalid(() => validateChatOperationProjection(value, scope));
  patch.truncated = true; patch.omittedRows = 1;
  assert.equal(validateChatOperationProjection(value, scope).changes.state, "available");
  patch.truncated = false;
  invalid(() => validateChatOperationProjection(value, scope));
});

test("operation ceilings apply across files, hunks, rows, UTF-8 bytes and retained slices", () => {
  const mutations = [
    ({ changes }: ReturnType<typeof available>) => { changes.files = Array.from({ length: 9 }, (_, i) => ({ ...changes.files[0]!, path: `file-${i}` })); },
    ({ patch }: ReturnType<typeof available>) => { patch.hunks = Array.from({ length: 17 }, () => ({ oldStart: 1, newStart: 1, rows: [] })); },
    ({ patch }: ReturnType<typeof available>) => { delete patch.counts; patch.hunks = [100, 101].map(n => ({ oldStart: 1, newStart: 1, rows: Array.from({ length: n }, () => ({ kind: "context" as const, text: "" })) })); },
    ({ patch }: ReturnType<typeof available>) => { patch.hunks[0]!.rows[0]!.text = "x".repeat(8001); },
    ({ patch }: ReturnType<typeof available>) => { patch.hunks[0]!.rows[0]!.text = "界".repeat(3000); },
    ({ changes }: ReturnType<typeof available>) => { changes.files.push(structuredClone(changes.files[0]!)); },
  ];
  for (const mutate of mutations) { const fixture = available(); mutate(fixture); invalid(() => validateChatOperationProjection(fixture.value, scope)); }
  const minimal = { ...operation(), changes: { state: "unavailable" as const, reason: "evicted" as const } };
  const sixty = Array.from({ length: 60 }, (_, i) => ({ ...minimal, operationId: id(i + 20) }));
  assert.equal(validateChatOperationRetention(sixty, scope).length, 60);
  invalid(() => validateChatOperationRetention([...sixty, { ...minimal, operationId: id(100) }], scope));
  invalid(() => validateChatOperationRetention([minimal, minimal], scope));
  const { value, patch } = available(); patch.hunks[0]!.rows[0]!.text = "x".repeat(5000);
  assert.equal(validateChatOperationProjection(value, scope).changes.state, "available");
  invalid(() => validateChatOperationRetention(Array.from({ length: 30 }, (_, i) => ({ ...value, operationId: id(i + 20) })), scope));
});

test("contract validators reject accessors, symbols, prototypes and sparse arrays without invoking getters", () => {
  let calls = 0;
  const accessor = { ...request };
  Object.defineProperty(accessor, "confirmed", { enumerable: true, get() { calls++; return true; } });
  invalid(() => validateChatPrefixBranchRequest(accessor));
  invalid(() => validateChatPrefixBranchRequest({ ...request, [Symbol("authority")]: true }));
  invalid(() => validateChatPrefixBranchRequest(Object.create(request)));
  const { value, changes } = available();
  Object.defineProperty(changes.files, "0", { enumerable: true, get() { calls++; return {}; } });
  invalid(() => validateChatOperationProjection(value, scope));
  invalid(() => validateChatOperationRetention(new Array(1), scope));
  assert.equal(calls, 0);
});

test("prefix history loss cannot report truncated messages with zero omitted text", () => {
  invalid(() => validateChatPrefixBranchResult({ ...success, history: {
    omittedMessages: 0, truncatedMessages: 1, omittedTextBytes: 0,
  } }, request));
});

test("operation row ceiling admits the exact limit and hunk ceiling is aggregate across files", () => {
  const { value, patch, changes } = available();
  delete patch.counts;
  patch.hunks = [{ oldStart: 1, newStart: 1, rows: Array.from({ length: 200 }, () => ({ kind: "context", text: "" })) }];
  assert.equal(validateChatOperationProjection(value, scope).changes.state, "available");
  patch.hunks = Array.from({ length: 8 }, () => ({ oldStart: 1, newStart: 1, rows: [] }));
  changes.files.push({ ...structuredClone(changes.files[0]!), path: "other.ts" });
  assert.equal(validateChatOperationProjection(value, scope).changes.state, "available");
  patch.hunks.push({ oldStart: 1, newStart: 1, rows: [] });
  invalid(() => validateChatOperationProjection(value, scope));
});

test("compiled chat contracts run without Node imports/globals", async () => {
  const source = await readFile(new URL("../../dist/chat-presentation-contracts.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\bimport\s|\b(?:process|Buffer|require)\b/);
  assert.equal(runInNewContext(`${source.replace(/^export /gm, "")}\nvalidateChatPrefixBranchRequest(${JSON.stringify(request)}).version`, { TextEncoder }), 1);
});
