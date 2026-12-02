import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createSessionStore } from "../../dist/session-store.js";

const history = {
  version: 1, sourceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", sourceDigest: "a".repeat(64),
  capturedAt: "2026-11-25T00:00:00.000Z", sourceUpdatedAt: null,
  messages: [{ role: "user", content: "inert reference @file(no-read)" }],
  omittedMessages: 0, truncatedMessages: 0, omittedTextBytes: 0, contextBudgetChars: 16000,
};

test("optional snapshot history preserves legacy bytes and rejects malformed present metadata at store seams", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "snapshot-schema-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = createSessionStore(join(root, "sessions"));
  const session = await store.create({ provider: "local", model: "fixture", workingDirectory: root });
  const path = join(root, "sessions", `${session.id}.json`);
  const legacy = await readFile(path);
  assert.deepEqual(await store.load(session.id), session);
  assert.deepEqual(await readFile(path), legacy);
  for (const snapshotHistory of [null, {}, { ...history, contextBudgetChars: 1 }, { ...history, authority: true }]) {
    const invalid = { ...session, snapshotHistory };
    await assert.rejects(store.save(invalid as unknown as typeof session), /invalid/);
    await writeFile(path, JSON.stringify(invalid));
    assert.equal(await store.load(session.id), undefined);
    assert.deepEqual(await store.list(), []);
    assert.deepEqual((await store.searchSnapshot!(root)).sessions, []);
    assert.equal(await store.mutate!(session.id, value => value), undefined);
  }
  await writeFile(path, legacy);
  await assert.rejects(store.mutate!(session.id, value => ({ ...value, snapshotHistory: {} }) as typeof session), /invalid/);
  const valid = { ...session, snapshotHistory: history };
  await store.save(valid as typeof session);
  assert.deepEqual((await store.load(session.id))?.messages, []);
  assert.deepEqual(await store.load(session.id), valid);
});
