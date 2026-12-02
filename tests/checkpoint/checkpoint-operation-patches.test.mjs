import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionCheckpoints, sensitiveContext } from "../../dist/checkpoint.js";
import { projectCheckpointOperation } from "../../dist/checkpoint-operation-patch.js";
import { safeCheckpointIoAvailable } from "../../dist/checkpoint-win32.js";
import { validateChatOperationProjection } from "../../dist/chat-presentation-contracts.js";
import { randomUUID } from "node:crypto";

const supported = safeCheckpointIoAvailable ? test : test.skip;
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "operation-patch-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, history: new SessionCheckpoints(root) };
}
function changes(history, result) {
  const value = history.operationChanges?.(result);
  assert.ok(value, "completion exposes typed checkpoint evidence, not prose IDs");
  const sessionId = randomUUID(); const lifecycle = randomUUID();
  validateChatOperationProjection({ version: 1, sessionId, lifecycle, runId: randomUUID(), operationId: randomUUID(),
    completion: result.ok ? "success" : value.state === "available" ? "partial" : "failed", changes: value }, { sessionId, lifecycle });
  return value;
}
function rows(value) { assert.equal(value.state, "available"); return value.files.flatMap(file => file.patch.hunks?.flatMap(hunk => hunk.rows) ?? []); }

supported("operation patches keep two exact historical edits despite a later external writer", async t => {
  const { root, history } = await fixture(t);
  await writeFile(join(root, "a.txt"), "one\r\nTürkçe 🐉\r\n");
  const first = history.mutate([{ path: "a.txt", content: "two\r\nTürkçe 🐉\r\n" }]);
  const second = history.mutate([{ path: "a.txt", content: "three\r\nTürkçe 🐉\r\n" }]);
  await writeFile(join(root, "a.txt"), "external\n");
  const a = changes(history, first); const b = changes(history, second);
  assert.deepEqual(rows(a), [{ kind: "deleted", text: "one" }, { kind: "added", text: "two" }, { kind: "context", text: "Türkçe 🐉" }]);
  assert.deepEqual(rows(b).slice(0, 2), [{ kind: "deleted", text: "two" }, { kind: "added", text: "three" }]);
  assert.notEqual(a.receiptId, b.receiptId);
  a.files[0].path = "tampered";
  assert.equal(changes(history, first).files[0].path, "a.txt");
});

supported("operation receipts cover additions, deletions and unchanged bytes", async t => {
  const { history } = await fixture(t);
  const a = changes(history, history.mutate([{ path: "a.txt", content: "a\n" }]));
  const b = changes(history, history.mutate([{ path: "a.txt", content: "a\n" }]));
  const c = changes(history, history.mutate([{ path: "a.txt", content: null }]));
  assert.deepEqual([a, b, c].map(v => v.files[0].change), ["added", "unchanged", "deleted"]);
  assert.deepEqual([a, b, c].map(v => v.files[0].patch.counts), [
    { scope: "complete", added: 1, deleted: 0 }, { scope: "complete", added: 0, deleted: 0 }, { scope: "complete", added: 0, deleted: 1 },
  ]);
});

supported("sensitive, binary and oversized admission has explicit non-diff evidence", async t => {
  const { root, history } = await fixture(t);
  for (const [path, content, reason] of [[".env", "nothing", "sensitive"], ["secret.txt", "password=fixture", "sensitive"], ["nul.txt", "a\0b", "binary"], ["huge.txt", "x".repeat(262145), "oversized"]]) {
    const result = history.mutate([{ path, content }]);
    assert.equal(result.ok, false);
    assert.deepEqual(changes(history, result), { state: "unavailable", reason });
  }
  await writeFile(join(root, "invalid.txt"), Buffer.from([0xff, 0xfe]));
  assert.deepEqual(changes(history, history.mutate([{ path: "invalid.txt", content: "a" }])), { state: "unavailable", reason: "binary" });
});

supported("bounded diff never invents clipped lines and discloses row, byte and input/work omissions", async t => {
  const { history } = await fixture(t);
  const long = changes(history, history.mutate([{ path: "long.txt", content: "🐉".repeat(3000) + "\n" }]));
  assert.deepEqual(rows(long), []);
  assert.equal(long.files[0].patch.truncated, true);
  assert.equal(long.files[0].patch.omittedRows, 1);
  const many = changes(history, history.mutate([{ path: "many.txt", content: "a\n".repeat(300) }]));
  assert.equal(rows(many).length, 200);
  assert.equal(many.files[0].patch.omittedRows, 100);
  assert.deepEqual(many.files[0].patch.counts, { scope: "complete", added: 300, deleted: 0 });
  // Short tokens avoid the independent redactor's oversized-token refusal.
  const huge = changes(history, history.mutate([{ path: "big.txt", content: "x ".repeat(32769) }]));
  assert.deepEqual(huge.files[0].patch, { state: "unavailable", reason: "oversized" });
  history.mutate([{ path: "work.txt", content: "a\n".repeat(600) }]);
  const work = changes(history, history.mutate([{ path: "work.txt", content: "b\n".repeat(600) }]));
  assert.deepEqual(work.files[0].patch, { state: "unavailable", reason: "oversized" });
});

supported("eviction, clear and restart cannot recreate receipts from the worktree or result prose", async t => {
  const { root, history } = await fixture(t);
  const first = history.mutate([{ path: "a.txt", content: "original" }]);
  for (let i = 0; i < 33; i++) history.mutate([{ path: "a.txt", content: String(i) }]);
  assert.deepEqual(changes(history, first), { state: "unavailable", reason: "evicted" });
  assert.deepEqual(changes(new SessionCheckpoints(root), first), { state: "unavailable", reason: "restart" });
  const last = history.mutate([{ path: "a.txt", content: "last" }]);
  history.clear();
  assert.deepEqual(changes(history, last), { state: "unavailable", reason: "evicted" });
  assert.deepEqual(changes(history, { ...first }), { state: "unavailable", reason: "restart" });
});

test("projection inspects complete bounded documents before display clipping and never leaks sensitive suffixes", () => {
  const project = (path, before, after) => projectCheckpointOperation([{ path,
    before: { bytes: before === null ? null : Buffer.from(before) }, after: { bytes: Buffer.from(after) } }], false, sensitiveContext);
  const sensitive = project("ordinary.txt", null, "harmless context\n".repeat(700) + "password=synthetic-fixture-secret\n");
  assert.deepEqual(sensitive.files[0].patch, { state: "unavailable", reason: "sensitive" });
  assert.doesNotMatch(JSON.stringify(sensitive), /synthetic-fixture-secret|harmless/);
  const hidden = project("password=synthetic-path", null, "public");
  assert.equal(hidden.files.length, 0); assert.equal(hidden.omittedFiles, 1);
  const binary = project("plain.txt", null, "a\0b");
  assert.deepEqual(binary.files[0].patch, { state: "unavailable", reason: "binary" });
  const controls = project("plain.txt", null, "hello\u001b[31m");
  assert.deepEqual(controls.files[0].patch, { state: "unavailable", reason: "unavailable" });
});

supported("existing oversized images are unavailable, and aggregate file/image evidence stays bounded", async t => {
  const { root, history } = await fixture(t);
  await writeFile(join(root, "existing.txt"), "x".repeat(262145));
  const rejected = history.mutate([{ path: "existing.txt", content: "replacement" }]);
  assert.equal(rejected.ok, false);
  assert.deepEqual(changes(history, rejected), { state: "unavailable", reason: "oversized" });
  const many = changes(history, history.mutate(Array.from({ length: 12 }, (_, n) => ({ path: `file-${n}`, content: `line-${n}\n` }))));
  assert.equal(many.files.length, 8); assert.equal(many.omittedFiles, 4);
  assert.ok(Buffer.byteLength(JSON.stringify(many)) < 8192);
});

test("line alignment is deterministic for repeated lines, empty files and end-of-line changes", () => {
  function project(before, after) {
    return projectCheckpointOperation([{ path: "a", before: { bytes: Buffer.from(before) }, after: { bytes: Buffer.from(after) } }], false, sensitiveContext).files[0].patch;
  }
  const repeated = project("a\nb\na\n", "a\na\nb\n");
  assert.deepEqual(repeated, project("a\nb\na\n", "a\na\nb\n"));
  assert.deepEqual(repeated.counts, { scope: "complete", added: 1, deleted: 1 });
  assert.deepEqual(project("", "").counts, { scope: "complete", added: 0, deleted: 0 });
  assert.deepEqual(project("a\r\n", "a\n").counts, { scope: "complete", added: 1, deleted: 1 });
  assert.deepEqual(project("a", "a\n").counts, { scope: "complete", added: 1, deleted: 1 });
});
