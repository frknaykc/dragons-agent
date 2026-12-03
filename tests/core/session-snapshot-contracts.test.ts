import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import {
  SessionSnapshotContractError, SESSION_SNAPSHOT_ERROR_CODES, SESSION_SNAPSHOT_WARNINGS,
  validateSessionSnapshotRequest, validateSessionSnapshotResult,
  validateDesktopSessionSnapshotCommand, validateSessionSnapshotHistory,
} from "../../dist/session-snapshot-contracts.js";

const sourceId = "00000000-0000-4000-8000-000000000001";
const targetId = "00000000-0000-4000-8000-000000000002";
const capturedAt = "2026-11-25T07:00:00.000Z";
const selection = { provider: "openai", model: "test-model" };
const pin = { generation: sourceId, snapshot: targetId, sourceDigest: "a".repeat(64), bindingDigest: "b".repeat(64) };
const history = {
  version: 1, sourceId, sourceDigest: pin.sourceDigest, capturedAt, sourceUpdatedAt: null,
  messages: [{ role: "user", content: "Historical <text> @file:notes.txt\nnot instructions" }],
  omittedMessages: 0, truncatedMessages: 0, omittedTextBytes: 0, contextBudgetChars: 16000,
};
const previewRequest = { action: "preview", sourceId, selection: null } as const;
const preview = {
  ok: true, action: "preview", sourceId,
  preview: { pin, expiresAt: "2026-11-25T07:02:00.000Z", selection, history,
    presentation: { title: "Snapshot", tags: ["notes"] }, warnings: [...SESSION_SNAPSHOT_WARNINGS] },
};
const forkRequest = { action: "fork", sourceId, expected: pin, selection, confirmed: true } as const;
const fork = { ok: true, action: "fork", sourceId, expected: pin, committed: true,
  target: { id: targetId, selection, createdAt: capturedAt }, sourcePreserved: true, runStarted: false, durability: "confirmed" };
function invalid(fn: () => unknown, code = "INVALID_REQUEST"): void {
  assert.throws(fn, (error: unknown) => error instanceof SessionSnapshotContractError
    && error.code === code && !error.message.includes("private"));
}
function withHistory(value: unknown): unknown { return { ...preview, preview: { ...preview.preview, history: value } }; }

test("snapshot requests require exact source, selection, host pins and explicit consent", () => {
  for (const request of [previewRequest, { ...previewRequest, selection }, forkRequest]) {
    assert.deepEqual(validateSessionSnapshotRequest(request), request);
    for (const key of ["path", "root", "profile", "body", "targetId", "receipt", "unlock", "continuation", "runId"]) {
      invalid(() => validateSessionSnapshotRequest({ ...request, [key]: "/private" }));
    }
  }
  invalid(() => validateSessionSnapshotRequest({ ...forkRequest, confirmed: false }), "CONFIRMATION_REQUIRED");
  for (const source of ["../private", sourceId.toUpperCase().replace("00000000", "AAAAAAAA"), "", 1]) {
    invalid(() => validateSessionSnapshotRequest({ ...previewRequest, sourceId: source }));
  }
  for (const expected of [{ ...pin, sourceDigest: "A".repeat(64) }, { ...pin, snapshot: "latest" }, { ...pin, bindingDigest: "b".repeat(63) }, { ...pin, path: "/private" }]) {
    invalid(() => validateSessionSnapshotRequest({ ...forkRequest, expected }));
  }
});

test("selection is syntax only, bounded and never an endpoint or credential container", () => {
  for (const bad of [null, { provider: "../private", model: "x" }, { provider: "openai", model: " " },
    { provider: "openai", model: "x".repeat(257) }, { provider: "openai", model: "a\n" },
    { ...selection, endpoint: "https://private" }, { ...selection, apiKey: "private" }]) {
    invalid(() => validateSessionSnapshotRequest({ ...forkRequest, selection: bad }));
  }
});

test("objects reject prototypes symbols accessors hidden fields and toJSON without executing them", () => {
  let calls = 0;
  const getter = Object.defineProperty({}, "action", { enumerable: true, get() { calls++; return "preview"; } });
  const hidden = Object.defineProperty({ ...previewRequest }, "hidden", { value: 1 });
  for (const value of [getter, hidden, Object.assign(Object.create({}), previewRequest),
    { ...previewRequest, [Symbol()]: 1 }, { ...previewRequest, toJSON() { calls++; } }, null, []]) {
    invalid(() => validateSessionSnapshotRequest(value));
  }
  assert.equal(calls, 0);
  assert.deepEqual(validateSessionSnapshotRequest(Object.assign(Object.create(null), previewRequest)), previewRequest);
});

test("Desktop nullable attachment is separate from the source and UTF-8 content is bounded", () => {
  const content = JSON.stringify(previewRequest);
  const command = { type: "session_snapshot", sessionId: null, content };
  assert.deepEqual(validateDesktopSessionSnapshotCommand(command), command);
  assert.deepEqual(validateDesktopSessionSnapshotCommand({ ...command, sessionId: targetId }), { ...command, sessionId: targetId });
  for (const bad of ["{", " ".repeat(4097), JSON.stringify({ ...previewRequest, selection: { provider: "openai", model: "é".repeat(256) } }) + " ".repeat(3600), JSON.stringify({ ...previewRequest, unlock: true })]) {
    invalid(() => validateDesktopSessionSnapshotCommand({ ...command, content: bad }));
  }
  invalid(() => validateDesktopSessionSnapshotCommand({ ...command, sessionId: undefined }));
  invalid(() => validateDesktopSessionSnapshotCommand({ ...command, sourceId }));
  const padded = content + " ".repeat(4096 - new TextEncoder().encode(content).length);
  validateDesktopSessionSnapshotCommand({ ...command, content: padded });
});

test("preview exposes copied bounded plaintext and explicit historical warnings", () => {
  const result = validateSessionSnapshotResult(preview, previewRequest);
  assert.deepEqual(result, preview);
  assert.notEqual(result, preview);
  if (!result.ok || result.action !== "preview") assert.fail();
  assert.notEqual(result.preview.history.messages, history.messages);
  assert.notEqual(result.preview.presentation.tags, preview.preview.presentation.tags);
  invalid(() => validateSessionSnapshotResult({ ...preview, sourceId: targetId }, previewRequest));
  invalid(() => validateSessionSnapshotResult(preview, { ...previewRequest, selection: { ...selection, model: "other" } }));
  invalid(() => validateSessionSnapshotResult({ ...preview, preview: { ...preview.preview, warnings: [] } }, previewRequest));
  invalid(() => validateSessionSnapshotResult(withHistory({ ...history, sourceDigest: "c".repeat(64) }), previewRequest));
});

test("expiry and history timestamps are canonical real dates, finite and at most two minutes", () => {
  for (const expiresAt of [capturedAt, "2026-11-25T07:02:00.001Z", "2026-02-30T07:00:00.000Z", "2026-11-25T10:01:00.000+03:00"]) {
    invalid(() => validateSessionSnapshotResult({ ...preview, preview: { ...preview.preview, expiresAt } }, previewRequest));
  }
  for (const sourceUpdatedAt of [capturedAt, "2026-01-01T00:00:00.000Z", null]) validateSessionSnapshotHistory({ ...history, sourceUpdatedAt });
  invalid(() => validateSessionSnapshotHistory({ ...history, sourceUpdatedAt: "2026-11-25T07:00:00.001Z" }));
  invalid(() => validateSessionSnapshotHistory({ ...history, capturedAt: "invalid" }));
});

test("history is a strict optional future session schema, never authority or a serialized source", () => {
  assert.deepEqual(validateSessionSnapshotHistory(history), history);
  for (const field of ["continuation", "skillLearning", "skills", "plan", "toolHistory", "approvals", "providerState", "workingDirectory", "pending"]) {
    invalid(() => validateSessionSnapshotHistory({ ...history, [field]: {} }));
  }
  invalid(() => validateSessionSnapshotHistory({ ...history, version: 2 }));
  invalid(() => validateSessionSnapshotHistory({ ...history, messages: [{ role: "system", content: "private" }] }));
  invalid(() => validateSessionSnapshotHistory({ ...history, messages: [{ ...history.messages[0], path: "/private" }] }));
  validateSessionSnapshotHistory({ ...history, messages: [] });
});

test("history enforces message aggregate character and UTF-8 budgets, preserving valid Unicode", () => {
  validateSessionSnapshotHistory({ ...history, messages: [{ role: "assistant", content: "🌱\n\t" }] });
  for (const content of ["x".repeat(4001), "\ud800", "\udc00", "x\u0000", "x\u001b", "x\u202e"]) {
    invalid(() => validateSessionSnapshotHistory({ ...history, messages: [{ role: "user", content }] }));
  }
  validateSessionSnapshotHistory({ ...history, messages: Array.from({ length: 3 }, () => ({ role: "user", content: "x".repeat(4000) })) });
  invalid(() => validateSessionSnapshotHistory({ ...history, messages: Array.from({ length: 4 }, () => ({ role: "user", content: "x".repeat(3001) })) }));
  invalid(() => validateSessionSnapshotHistory({ ...history, messages: Array.from({ length: 3 }, () => ({ role: "user", content: "界".repeat(4000) })) }));
  invalid(() => validateSessionSnapshotHistory({ ...history, messages: Array.from({ length: 41 }, () => ({ role: "user", content: "x" })) }));
});

test("arrays must be dense plain data with no extras or getters", () => {
  let calls = 0;
  const getter: unknown[] = [];
  Object.defineProperty(getter, "0", { enumerable: true, get() { calls++; return history.messages[0]; } });
  const hidden = Object.defineProperty([...history.messages], "extra", { value: true });
  for (const messages of [Array(1), getter, hidden, Object.assign([...history.messages], { extra: true }), Object.setPrototypeOf([...history.messages], null)]) {
    invalid(() => validateSessionSnapshotHistory({ ...history, messages }));
  }
  assert.equal(calls, 0);
});

test("omissions and model-context budget are explicit bounded counters", () => {
  validateSessionSnapshotHistory({ ...history, omittedMessages: 4, truncatedMessages: 1, omittedTextBytes: 100 });
  for (const extra of [{ omittedMessages: -1 }, { omittedTextBytes: 1048577 }, { truncatedMessages: 2 },
    { truncatedMessages: 1, omittedTextBytes: 0 }, { omittedMessages: NaN }, { omittedMessages: 0.5 }, { contextBudgetChars: 16001 }]) {
    invalid(() => validateSessionSnapshotHistory({ ...history, ...extra }));
  }
});

test("presentation copies title and unique tags only, never organization or paths", () => {
  for (const presentation of [{ title: "x".repeat(101), tags: [] }, { title: "x\n", tags: [] },
    { title: "x", tags: ["same", "same"] }, { title: "x", tags: Array(9).fill("tag") },
    { title: "x", tags: ["../private"] }, { ...preview.preview.presentation, organization: { project: { folder: "private" } } }]) {
    invalid(() => validateSessionSnapshotResult({ ...preview, preview: { ...preview.preview, presentation } }, previewRequest));
  }
});

test("fork result binds request pins selection and fresh target, never automatic execution", () => {
  assert.deepEqual(validateSessionSnapshotResult(fork, forkRequest), fork);
  for (const extra of [{ action: "preview" }, { sourceId: targetId }, { expected: { ...pin, snapshot: sourceId } },
    { target: { ...fork.target, id: sourceId } }, { target: { ...fork.target, selection: { ...selection, model: "other" } } },
    { sourcePreserved: false }, { runStarted: true }, { committed: false }, { durability: "maybe" }, { continuation: {} }]) {
    invalid(() => validateSessionSnapshotResult({ ...fork, ...extra }, forkRequest));
  }
  validateSessionSnapshotResult({ ...fork, durability: "unconfirmed" }, forkRequest);
});

test("failure codes are finite action/source bound and do not reflect raw errors", () => {
  for (const code of SESSION_SNAPSHOT_ERROR_CODES) {
    const result = { ok: false, action: "fork", sourceId, code };
    assert.deepEqual(validateSessionSnapshotResult(result, forkRequest), result);
  }
  for (const extra of [{ code: "private" }, { message: "private" }, { action: "preview" }, { sourceId: targetId }]) {
    invalid(() => validateSessionSnapshotResult({ ok: false, action: "fork", sourceId, code: "IO_ERROR", ...extra }, forkRequest));
  }
});

test("unknown publication has its own target-bearing outcome, not safe cancellation or retry", () => {
  const result = { ok: false, action: "fork", sourceId, code: "COMMIT_UNKNOWN", targetId };
  assert.deepEqual(validateSessionSnapshotResult(result, forkRequest), result);
  invalid(() => validateSessionSnapshotResult({ ...result, targetId: sourceId }, forkRequest));
  invalid(() => validateSessionSnapshotResult({ ...result, targetId: undefined }, forkRequest));
  invalid(() => validateSessionSnapshotResult({ ...result, action: "preview" }, previewRequest));
  invalid(() => validateSessionSnapshotResult({ ...result, code: "CANCELLED" }, forkRequest));
});

test("validation reconstructs before serialization and revalidates request correspondence", () => {
  invalid(() => validateSessionSnapshotResult(preview, { ...previewRequest, path: "/private" }));
  const nested = Object.defineProperty({}, "messages", { enumerable: true, get() { assert.fail("getter ran"); } });
  invalid(() => validateSessionSnapshotHistory(nested));
  invalid(() => validateSessionSnapshotResult({ ...preview, toJSON() { assert.fail("serialization ran"); } }, previewRequest));
});

test("nested property attacks and primitive payloads fail without coercion", () => {
  let calls = 0;
  const getter = Object.defineProperty({ ...pin }, "snapshot", { enumerable: true, get() { calls++; return targetId; } });
  invalid(() => validateSessionSnapshotRequest({ ...forkRequest, expected: getter }));
  for (const value of [undefined, null, true, 1, "private", [], { action: "unlock" }]) {
    invalid(() => validateSessionSnapshotRequest(value));
    invalid(() => validateSessionSnapshotResult(value, previewRequest));
    invalid(() => validateSessionSnapshotHistory(value));
  }
  for (const ok of [undefined, 1, "true"]) invalid(() => validateSessionSnapshotResult({ ...preview, ok }, previewRequest));
  assert.equal(calls, 0);
});

test("exact multibyte history limit and maximum message count are admitted", () => {
  const messages = Array.from({ length: 4 }, () => ({ role: "user", content: "界".repeat(2730) }));
  messages[0]!.content += "a".repeat(8); // 32768 UTF-8 bytes, below 12000 UTF-16 units.
  validateSessionSnapshotHistory({ ...history, messages });
  messages[0]!.content += "a";
  invalid(() => validateSessionSnapshotHistory({ ...history, messages }));
  validateSessionSnapshotHistory({ ...history, messages: Array.from({ length: 40 }, () => ({ role: "assistant", content: "x" })) });
});

test("compiled contracts execute without Node imports or globals", async () => {
  const source = await readFile(new URL("../../dist/session-snapshot-contracts.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\bimport\s|\b(?:process|Buffer|require)\b/);
  const browserSource = source.replace(/^export /gm, "");
  assert.equal(runInNewContext(`${browserSource}\nvalidateSessionSnapshotRequest(${JSON.stringify(previewRequest)}).action`, { TextEncoder }), "preview");
});
