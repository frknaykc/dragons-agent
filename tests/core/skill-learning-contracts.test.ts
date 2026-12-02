import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import {
  SkillLearningContractError, validateSkillLearningRequest, validateSkillLearningResult,
  validateDesktopSkillLearningCommand, type SkillLearningRequest,
} from "../../dist/skill-learning-contracts.js";

const uuid = "00000000-0000-4000-8000-000000000001";
const next = "00000000-0000-4000-8000-000000000002";
const pin = { generation: uuid, snapshot: uuid };
const target = { scope: "USER", workspace: null, id: "notes", digest: "a".repeat(64) };
const suggestion = { target, kind: "maintenance", reason: "no_observation", other: null };
const status = { pin, state: "ready", enabled: false, dropped: 0, lastError: null, evidence: "committed_context_inclusion", coverage: "bounded_not_complete", lossScope: "host_lifetime", retentionDays: 365, dedupeDays: 30 };
function invalid(fn: () => unknown, code = "INVALID_REQUEST"): void {
  assert.throws(fn, (error: unknown) => error instanceof SkillLearningContractError && error.code === code && !error.message.includes("private"));
}
function reply(request: SkillLearningRequest, extra = {}): unknown {
  return { ok: true, action: request.action, status, ...extra };
}

test("read DTOs are exact and never admit run proof, workspace paths, or bodies", () => {
  for (const action of ["status", "usage", "suggestions"]) {
    assert.deepEqual(validateSkillLearningRequest({ action }), { action });
    for (const field of ["workspace", "profile", "runId", "committed", "body", "path"]) invalid(() => validateSkillLearningRequest({ action, [field]: "/private" }));
  }
  invalid(() => validateSkillLearningRequest({ action: "record", runId: uuid }));
});

test("mutations require exact optimistic pins and explicit consent", () => {
  for (const action of ["enable", "disable", "reset", "dismiss"]) {
    const request = { action, expected: pin, confirmed: true, ...(action === "dismiss" ? { suggestion } : {}) };
    assert.deepEqual(validateSkillLearningRequest(request), request);
    invalid(() => validateSkillLearningRequest({ ...request, confirmed: false }), "CONFIRMATION_REQUIRED");
    invalid(() => validateSkillLearningRequest({ ...request, expected: { ...pin, snapshot: "latest" } }));
    invalid(() => validateSkillLearningRequest({ ...request, path: "/private" }));
  }
});

test("suggestions bind exact scope workspace revision reason and merge partner", () => {
  const request = { action: "dismiss", expected: pin, confirmed: true, suggestion };
  const project = { ...target, scope: "PROJECT", workspace: "b".repeat(64) };
  assert.equal(validateSkillLearningRequest({ ...request, suggestion: { ...suggestion, target: project } }).action, "dismiss");
  for (const bad of [{ ...target, workspace: "b".repeat(64) }, { ...project, workspace: null }, { ...project, workspace: "/private" }, { ...target, digest: "A".repeat(64) }, { ...target, id: "../private" }]) invalid(() => validateSkillLearningRequest({ ...request, suggestion: { ...suggestion, target: bad } }));
  for (const bad of [{ ...suggestion, reason: "duplicate" }, { ...suggestion, kind: "archive" }, { ...suggestion, other: target }]) invalid(() => validateSkillLearningRequest({ ...request, suggestion: bad }));
  const merge = { target, kind: "merge", reason: "duplicate", other: { ...target, id: "other" } };
  validateSkillLearningRequest({ ...request, suggestion: merge });
  invalid(() => validateSkillLearningRequest({ ...request, suggestion: { ...merge, other: target } }));
  invalid(() => validateSkillLearningRequest({ ...request, suggestion: { ...merge, other: { ...merge.other, digest: "b".repeat(64) } } }));
});

test("rejects hostile object shapes without invoking getters or serialization", () => {
  let calls = 0;
  const getter = Object.defineProperty({}, "action", { enumerable: true, get() { calls++; return "status"; } });
  for (const value of [getter, Object.assign(Object.create({}), { action: "status" }), { action: "status", toJSON() { calls++; } }, { action: "status", [Symbol()]: true }, null, []]) invalid(() => validateSkillLearningRequest(value));
  assert.equal(calls, 0);
});

test("Desktop envelope is bounded UTF-8 JSON and has no authority additions", () => {
  const command = { type: "skills_learning", sessionId: uuid, content: '{"action":"status"}' };
  assert.deepEqual(validateDesktopSkillLearningCommand(command), command);
  for (const content of ["{", " ".repeat(4097), JSON.stringify({ action: "status", path: "/private" }), JSON.stringify({ action: "record", committed: true })]) invalid(() => validateDesktopSkillLearningCommand({ ...command, content }));
  invalid(() => validateDesktopSkillLearningCommand({ ...command, generation: uuid }));
  invalid(() => validateDesktopSkillLearningCommand({ ...command, sessionId: "../private" }));
});

test("status preserves absent damaged legacy distinctions and finite errors", () => {
  const request = { action: "status" } as const;
  for (const state of ["absent", "ready", "legacy", "corrupt", "linked", "oversized", "unavailable"]) {
    const value = reply(request, { status: { ...status, state } });
    assert.deepEqual(validateSkillLearningResult(value, request), value);
    if (state !== "ready") invalid(() => validateSkillLearningResult(reply(request, { status: { ...status, state, enabled: true } }), request));
  }
  for (const lastError of ["BUSY", "IO_ERROR", "CAPACITY", "CLOCK_ANOMALY"]) validateSkillLearningResult(reply(request, { status: { ...status, lastError, dropped: 1 } }), request);
  invalid(() => validateSkillLearningResult(reply(request, { status: { ...status, dropped: -1 } }), request));
  invalid(() => validateSkillLearningResult(reply(request, { status: { ...status, lastError: "/private" } }), request));
});

test("usage keeps old digest and workspace evidence separate with canonical timestamps", () => {
  const request = { action: "usage" } as const;
  const row = { target, count: 1, firstIncludedAt: "2026-01-01T00:00:00.000Z", lastIncludedAt: "2026-01-02T00:00:00.000Z", revisionState: "current" };
  const rows = [row, { ...row, target: { ...target, digest: "b".repeat(64) }, revisionState: "historical" }, { ...row, target: { ...target, scope: "PROJECT", workspace: "c".repeat(64) } }];
  assert.deepEqual(validateSkillLearningResult(reply(request, { entries: rows }), request), reply(request, { entries: rows }));
  for (const bad of [{ ...row, count: 0 }, { ...row, count: Infinity }, { ...row, firstIncludedAt: "2026-02-30T00:00:00.000Z" }, { ...row, lastIncludedAt: "2025-01-01T00:00:00.000Z" }, { ...row, runId: uuid }]) invalid(() => validateSkillLearningResult(reply(request, { entries: [bad] }), request));
  invalid(() => validateSkillLearningResult(reply(request, { entries: [row, row] }), request));
  invalid(() => validateSkillLearningResult(reply(request, { entries: Array(257).fill(row) }), request));
  invalid(() => validateSkillLearningResult(reply(request, { entries: Array(1) }), request));
  invalid(() => validateSkillLearningResult(reply(request, { status: { ...status, state: "corrupt" }, entries: [] }), request));
});

test("suggestion lists reject duplicates, getters, extra properties and oversized arrays", () => {
  const request = { action: "suggestions" } as const;
  validateSkillLearningResult(reply(request, { entries: [suggestion] }), request);
  const getter: unknown[] = [];
  Object.defineProperty(getter, "0", { enumerable: true, get() { throw new Error("must not run"); } });
  for (const entries of [[suggestion, suggestion], Array(257).fill(suggestion), getter, Object.assign([suggestion], { extra: true })]) invalid(() => validateSkillLearningResult(reply(request, { entries }), request));
});

test("results correspond to action, expected snapshot, resulting preference and dismissal identity", () => {
  const request = validateSkillLearningRequest({ action: "enable", expected: pin, confirmed: true });
  const value = reply(request, { expected: pin, status: { ...status, enabled: true, pin: { ...pin, snapshot: next } } });
  validateSkillLearningResult(value, request);
  invalid(() => validateSkillLearningResult({ ...(value as object), action: "disable" }, request));
  invalid(() => validateSkillLearningResult(reply(request, { expected: pin }), request));
  invalid(() => validateSkillLearningResult({ ...(value as object), expected: { ...pin, generation: next } }, request));
  const dismiss = validateSkillLearningRequest({ action: "dismiss", expected: pin, confirmed: true, suggestion });
  const dismissed = reply(dismiss, { expected: pin, suggestion, status: { ...status, pin: { ...pin, snapshot: next } } });
  validateSkillLearningResult(dismissed, dismiss);
  invalid(() => validateSkillLearningResult({ ...(dismissed as object), suggestion: { ...suggestion, reason: "changed" } }, dismiss));
});

test("domain failures are finite, exact and action bound without raw messages", () => {
  const request = { action: "usage" } as const;
  const value = { ok: false, action: "usage", code: "CORRUPT_STATE" };
  assert.deepEqual(validateSkillLearningResult(value, request), value);
  for (const bad of [{ ...value, code: "/private" }, { ...value, message: "/private" }, { ...value, action: "status" }]) invalid(() => validateSkillLearningResult(bad, request));
});

test("compiled contract runs without Node globals or module imports", async () => {
  const source = await readFile(new URL("../../dist/skill-learning-contracts.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\bimport\s|\b(?:process|Buffer|require)\b/);
  const browserSource = source.replace(/^export /gm, "");
  assert.equal(runInNewContext(`${browserSource}\nvalidateSkillLearningRequest({action: 'status'}).action`, { TextEncoder }), "status");
});
