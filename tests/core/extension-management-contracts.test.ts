import assert from "node:assert/strict";
import test from "node:test";
import {
  SkillHubContractError,
  SKILL_HUB_MAX_DOCUMENT_BYTES,
  SKILL_HUB_MAX_ENTRIES,
  validateDesktopSkillHubCommand,
  validateSkillHubRequest,
  validateSkillHubResult,
  type SkillHubRequest,
} from "../../dist/extension-management-contracts.js";

const first = { source: "bundled", id: "quick-notes", version: "1.0.0", sha256: "a".repeat(64) } as const;
const next = { ...first, version: "1.1.0", sha256: "b".repeat(64) };
const list = { action: "list", source: "bundled", scope: "USER" } as const;
const preview = { action: "preview", source: "bundled", scope: "USER", id: first.id, version: first.version } as const;
const install = { action: "install", scope: "USER", target: first, expectedInstalled: null, confirmed: true } as const;
const update = { action: "update", scope: "USER", target: next, expectedInstalled: first, confirmed: true } as const;
const remove = { action: "remove", scope: "USER", target: first, expectedInstalled: first, confirmed: true } as const;
const sessionId = "12345678-1234-1234-1234-123456789abc";
const rejects = (value: unknown, code = "INVALID_MESSAGE"): void => {
  assert.throws(() => validateSkillHubRequest(value), (error: unknown) => error instanceof SkillHubContractError && error.code === code);
};

test("Hub contracts admit every read and explicitly confirmed pinned mutation, copying input", () => {
  for (const input of [list, preview, install, update, remove]) {
    const result = validateSkillHubRequest(input);
    assert.deepEqual(result, input);
    assert.notEqual(result, input);
    if (result.action === "install" || result.action === "update" || result.action === "remove") {
      assert.notEqual(result.target, (input as typeof install).target);
    }
  }
  const plain = Object.assign(Object.create(null), list);
  assert.deepEqual(validateSkillHubRequest(plain), list);
});

test("Hub request boundaries reject unknown keys, renderer roots, unsupported sources/scopes and actions", () => {
  for (const input of [null, [], "list", {}, { ...list, path: "/tmp/skills" }, { ...install, profile: "other" },
    { ...list, directory: "skills" }, { ...preview, url: "https://example.test" }, { ...list, action: "enable" },
    { ...install, target: { ...first, path: "SKILL.md" } }, { ...update, expectedInstalled: { ...first, digest: first.sha256 } }]) rejects(input);
  rejects({ ...list, source: "community" }, "UNSUPPORTED_SOURCE");
  rejects({ ...install, target: { ...first, source: "community" } }, "UNSUPPORTED_SOURCE");
  rejects({ ...list, scope: "PROJECT" }, "UNSUPPORTED_SCOPE");
  rejects({ ...remove, scope: "project" }, "UNSUPPORTED_SCOPE");
});

test("Hub identity grammar is bounded, canonical and path-free without coercion", () => {
  for (const id of ["../quick-notes", "a/b", "a\\b", ".", "A", "-a", "a-", "a\n", "a\r", "a\u2028", "a".repeat(65), 123, null]) rejects({ ...preview, id });
  for (const version of ["latest", "1", "1.0", "01.0.0", "1.0.0-beta", "1.0.0+local", "1/0/0", "1.0.0\n", "9".repeat(50), 1]) rejects({ ...preview, version });
  for (const sha256 of ["a".repeat(63), "A".repeat(64), "g".repeat(64), 12]) rejects({ ...install, target: { ...first, sha256 } });
  assert.equal(validateSkillHubRequest({ ...preview, id: "a".repeat(64), version: "999999999.0.0" }).action, "preview");
});

test("Hub mutations require confirmation and exact optimistic revision relationships", () => {
  for (const confirmed of [false, "true", 1, null, undefined]) rejects({ ...install, confirmed }, "CONFIRMATION_REQUIRED");
  const { confirmed: _confirmed, ...unconfirmed } = install;
  rejects(unconfirmed, "CONFIRMATION_REQUIRED");
  rejects({ ...install, expectedInstalled: first });
  rejects({ ...update, expectedInstalled: null });
  rejects({ ...remove, expectedInstalled: next });
  rejects({ ...update, expectedInstalled: { ...first, id: "other" } });
  rejects({ ...update, target: first, expectedInstalled: next }, "CONFLICT");
  rejects({ ...update, target: first }, "CONFLICT");
  const { expectedInstalled: _expectedInstalled, ...unpinned } = update;
  rejects(unpinned);
});

test("Hub validation never evaluates accessors or serialization hooks", () => {
  let calls = 0;
  const accessor = Object.defineProperty({ ...list }, "source", { enumerable: true, get() { calls++; return "bundled"; } });
  const hook = { ...list, toJSON() { calls++; return list; } };
  const inherited = Object.create(list);
  const hidden = Object.defineProperty({ ...list }, "path", { value: "/private", enumerable: false });
  const symbol = { ...list, [Symbol("root")]: "private" };
  for (const input of [accessor, hook, inherited, hidden, symbol]) rejects(input);
  rejects({ ...install, target: Object.defineProperty({ ...first }, "sha256", { enumerable: true, get() { calls++; return first.sha256; } }) });
  assert.equal(calls, 0);
});

test("Desktop Hub envelope retains existing flat-string IPC and validates inner JSON", () => {
  const input = { type: "skills_hub", sessionId, content: JSON.stringify(update) } as const;
  assert.deepEqual(validateDesktopSkillHubCommand(input), input);
  for (const invalid of [{ ...input, request: update }, { ...input, sessionId: "../session" },
    { ...input, content: "{" }, { ...input, content: " ".repeat(8193) }, { ...input, content: update },
    { ...input, content: JSON.stringify({ ...list, root: "/private" }) }, { ...input, type: "plugin_hub" }]) {
    assert.throws(() => validateDesktopSkillHubCommand(invalid), SkillHubContractError);
  }
});

test("Hub inventory explicitly retains absent, unchanged, modified and unavailable entries", () => {
  for (const installed of [{ state: "not_installed" }, { state: "installed_unchanged", revision: first },
    { state: "locally_modified", reason: "CONTENT_CHANGED" }, { state: "locally_modified", reason: "FOREIGN_FILES" },
    { state: "locally_modified", reason: "UNMANAGED" }, { state: "unavailable", reason: "CORRUPT_INSTALLATION" },
    { state: "unavailable", reason: "UNAVAILABLE" }]) {
    const input = { ok: true, action: "list", scope: "USER", source: "bundled", entries: [{ target: first, sourceState: "available", installed }] };
    assert.deepEqual(validateSkillHubResult(input, list), input);
  }
  const input = { ok: true, action: "list", scope: "USER", source: "bundled", entries: [
    { target: first, sourceState: "unavailable", installed: { state: "not_installed" } },
    { target: next, sourceState: "available", installed: { state: "not_installed" } },
  ] };
  assert.deepEqual(validateSkillHubResult(input, list), input);
  assert.throws(() => validateSkillHubResult({ ...input, entries: [input.entries[0], input.entries[0]] }, list));
  assert.throws(() => validateSkillHubResult({ ...input, entries: [{ ...input.entries[0], installed: { state: "installed_unchanged", revision: { ...first, id: "other" } } }] }, list));
});

test("Hub inventory rejects malformed, oversized, sparse and accessor collections without invoking getters", () => {
  const item = { target: first, sourceState: "available", installed: { state: "not_installed" } };
  const input = { ok: true, action: "list", scope: "USER", source: "bundled", entries: [item] };
  let calls = 0;
  const accessor = Object.defineProperty([item], "0", { enumerable: true, get() { calls++; return item; } });
  const hook = Object.assign([item], { toJSON() { calls++; return []; } });
  for (const entries of [null, {}, new Array(1), accessor, hook, Array(SKILL_HUB_MAX_ENTRIES + 1).fill(item),
    [{ ...item, sourceState: "unknown" }], [{ ...item, installed: { state: "not_installed", revision: null } }]]) {
    assert.throws(() => validateSkillHubResult({ ...input, entries }, list), SkillHubContractError);
  }
  assert.equal(calls, 0);
});

test("Hub preview is bounded advisory text tied to request identity and current installed revision", () => {
  const input = { ok: true, action: "preview", scope: "USER", target: first, installed: { state: "installed_unchanged", revision: first }, content: "---\nname: Quick Notes\n---\nKeep notes.\n" };
  assert.deepEqual(validateSkillHubResult(input, preview), input);
  for (const content of ["x".repeat(SKILL_HUB_MAX_DOCUMENT_BYTES), "Notes 🐉\tline\r\n"]) {
    assert.deepEqual(validateSkillHubResult({ ...input, content }, preview), { ...input, content });
  }
  for (const content of ["", "x".repeat(SKILL_HUB_MAX_DOCUMENT_BYTES + 1), "€".repeat(6000), "bad\u0000text", "bad\u001b[31m", "bad\u009b31m", "bad\ud800text"]) {
    assert.throws(() => validateSkillHubResult({ ...input, content }, preview), SkillHubContractError);
  }
  assert.throws(() => validateSkillHubResult({ ...input, target: next }, preview));
  assert.throws(() => validateSkillHubResult({ ...input, path: "/private/skills" }, preview));
});

test("Hub mutation replies bind exact before/after revisions without implicit session selection", () => {
  for (const request of [install, update, remove]) {
    const input = { ok: true, action: request.action, scope: "USER", target: request.target,
      previous: request.expectedInstalled, current: request.action === "remove" ? null : request.target };
    assert.deepEqual(validateSkillHubResult(input, request), input);
    assert.throws(() => validateSkillHubResult({ ...input, selected: true }, request));
    assert.throws(() => validateSkillHubResult({ ...input, target: { ...request.target, sha256: "c".repeat(64) } }, request));
    assert.throws(() => validateSkillHubResult({ ...input, previous: next }, request));
    assert.throws(() => validateSkillHubResult({ ...input, current: request.action === "remove" ? first : null }, request));
  }
});

test("Hub errors are finite credential-free codes; malformed replies fail closed", () => {
  for (const code of ["INVALID_MESSAGE", "UNSUPPORTED_SOURCE", "UNSUPPORTED_SCOPE", "NOT_FOUND", "CONFLICT", "BUSY", "NO_SESSION", "STALE_SESSION", "CLOSED", "MODIFIED_INSTALLATION", "CORRUPT_INSTALLATION", "SOURCE_CHANGED", "UNAVAILABLE", "CONFIRMATION_REQUIRED", "CANCELLED"]) {
    const reply = { ok: false, error: { code } };
    assert.deepEqual(validateSkillHubResult(reply, list), reply);
  }
  for (const input of [{ ok: false, error: { code: "EACCES", message: "/private" } },
    { ok: false, error: { code: "BUSY", stack: "private" } }, { ok: false, error: { code: "UNKNOWN" } },
    { ok: true, action: "remove", scope: "USER", target: first, previous: first, current: null }]) {
    assert.throws(() => validateSkillHubResult(input, list), SkillHubContractError);
  }
});

test("Hub validators return detached nested data rather than caller-owned authority objects", () => {
  const request = { ...update, target: { ...next }, expectedInstalled: { ...first } };
  const parsed = validateSkillHubRequest(request) as Extract<SkillHubRequest, { action: "update" }>;
  request.expectedInstalled.sha256 = "c".repeat(64);
  assert.equal(parsed.expectedInstalled.sha256, first.sha256);
  const reply = { ok: true, action: "preview", scope: "USER", target: { ...first }, installed: { state: "not_installed" }, content: "Advisory text" };
  const result = validateSkillHubResult(reply, preview);
  reply.target.sha256 = "d".repeat(64);
  assert.ok(result.ok && result.action === "preview");
  assert.equal(result.target.sha256, first.sha256);
});
