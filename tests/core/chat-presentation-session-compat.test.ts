import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createSessionStore, type DragonsSession } from "../../dist/session-store.js";
import { sessionTitleMode } from "../../dist/chat-presentation-contracts.js";

const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const assistantId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const at = "2026-11-26T12:00:00.000Z";
async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "chat-schema-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = createSessionStore(join(root, "sessions"));
  const session = await store.create({ provider: "local", model: "fixture", workingDirectory: root });
  return { root, store, session, path: join(root, "sessions", `${session.id}.json`) };
}

test("legacy reads/list/search do not migrate bytes, title provenance or historical completion timestamps", async t => {
  const { root, store, session, path } = await fixture(t);
  session.messages = [
    { role: "user", content: "fixture user", createdAt: at },
    { role: "assistant", content: "fixture assistant", createdAt: at },
    { role: "user", content: "legacy with unavailable date", createdAt: "unknown" },
  ];
  session.desktop = { title: "Manual legacy name", tags: ["fixture"], organization: { pinned: true } };
  await store.save(session);
  const before = await readFile(path);
  assert.deepEqual(await store.load(session.id), session);
  assert.deepEqual(await store.list(), [session]);
  assert.deepEqual((await store.searchSnapshot!(root)).sessions, [session]);
  assert.equal(sessionTitleMode(session.desktop.title), "manual");
  assert.deepEqual(await readFile(path), before);
  assert.equal(Object.hasOwn((await store.load(session.id))!.messages[0]!, "id"), false);
  assert.equal(Object.hasOwn((await store.load(session.id))!.desktop!, "titleProvenance"), false);
});

test("optional message identity/time and title provenance round-trip through save and atomic mutate", async t => {
  const { store, session } = await fixture(t);
  session.messages = [
    { role: "user", content: "fixture", createdAt: at, id: userId, timeProvenance: "host_submission" },
    { role: "assistant", content: "response", createdAt: at, id: assistantId, timeProvenance: "host_completion" },
  ];
  session.desktop = { title: "Fixture topic", tags: ["fixture"], organization: { pinned: true }, titleProvenance: { kind: "auto", generatorVersion: 1 } };
  await store.save(session);
  assert.deepEqual(await store.load(session.id), session);
  const changed = await store.mutate!(session.id, current => ({ ...current, desktop: {
    ...current.desktop!, title: "User rename", titleProvenance: { kind: "manual" },
  } }));
  assert.deepEqual(changed?.messages, session.messages);
  assert.deepEqual(changed?.desktop, { ...session.desktop, title: "User rename", titleProvenance: { kind: "manual" } });
  assert.deepEqual(await store.load(session.id), changed);
});

test("malformed optional metadata is rejected at save/load/list/search/mutate without replacing valid bytes", async t => {
  const { root, store, session, path } = await fixture(t);
  session.messages = [{ role: "user", content: "fixture", createdAt: at, id: userId, timeProvenance: "host_submission" }];
  session.desktop = { title: "Fixture", tags: [], titleProvenance: { kind: "manual" } };
  await store.save(session);
  const before = await readFile(path);
  const message = session.messages[0]!;
  const invalid = [
    { ...session, messages: [{ ...message, id: "display-0" }] },
    { ...session, messages: [{ ...message, id: null }] },
    { ...session, messages: [message, { ...message, content: "duplicate identity" }] },
    { ...session, messages: [{ ...message, timeProvenance: "host_completion" }] },
    { ...session, messages: [{ ...message, timeProvenance: "legacy_completion" }] },
    { ...session, messages: [{ ...message, createdAt: "2026-02-30T12:00:00.000Z" }] },
    { ...session, desktop: { ...session.desktop, titleProvenance: null } },
    { ...session, desktop: { ...session.desktop, titleProvenance: { kind: "auto", generatorVersion: 2 } } },
    { ...session, desktop: { ...session.desktop, titleProvenance: { kind: "manual", authority: true } } },
  ];
  for (const value of invalid) {
    await assert.rejects(store.save(value as DragonsSession), /invalid/);
    await assert.rejects(store.mutate!(session.id, () => value as DragonsSession), /invalid/);
    assert.deepEqual(await readFile(path), before);
    await writeFile(path, JSON.stringify(value));
    assert.equal(await store.load(session.id), undefined);
    assert.deepEqual(await store.list(), []);
    assert.deepEqual((await store.searchSnapshot!(root)).sessions, []);
    assert.equal(await store.mutate!(session.id, current => current), undefined);
    await writeFile(path, before);
  }
});
