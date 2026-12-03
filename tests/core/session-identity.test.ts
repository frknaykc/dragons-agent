import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createSessionStore } from "../../dist/session-store.js";

const id = "abcdefab-cdef-4abc-8def-abcdefabcdef";
const variants = [id.toUpperCase(), `A${id.slice(1)}`, `${id}\n`, `${id} `];

async function fixture(t: TestContext) {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), "dragons-session-identity-")));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const directory = join(workspace, "sessions");
  const store = createSessionStore(directory, { createId: () => id });
  const metadata = { workingDirectory: workspace, provider: "local", model: "fixture" };
  const session = await store.create(metadata);
  return { workspace, directory, store, session, metadata };
}

test("session store rejects noncanonical IDs before reads, writes, deletion or lock acquisition", async (t) => {
  const { workspace, directory, store, session, metadata } = await fixture(t);
  const file = join(directory, `${id}.json`);
  const before = await readFile(file, "utf8");
  for (const variant of variants) {
    assert.equal(await store.load(variant), undefined);
    assert.equal(await store.delete(variant), false);
    await assert.rejects(store.acquireExecution!(variant), /Invalid Dragons session ID/);
    await assert.rejects(store.mutate!(variant, () => { throw new Error("Mutation callback must not run."); }), /Invalid Dragons session ID/);
    await assert.rejects(store.removeOwned!(variant, workspace), /Invalid Dragons session ID/);
    await assert.rejects(store.save({ ...session, id: variant }), /invalid/);
    await assert.rejects(createSessionStore(directory, { createId: () => variant }).create(metadata), /valid Dragons session/);
    assert.equal(await readFile(file, "utf8"), before);
  }
  assert.deepEqual(await store.list(), [session]);
  assert.deepEqual((await store.searchSnapshot!(workspace)).sessions, [session]);
  const release = await store.acquireExecution!(id);
  await release();
  assert.equal(await store.removeOwned!(id, workspace), true);
  assert.equal(await store.load(id), undefined);
});

test("session reads and owned mutations reject a record whose ID differs from its filename", async (t) => {
  const { workspace, directory, store, session } = await fixture(t);
  const alias = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const file = join(directory, `${alias}.json`);
  const content = JSON.stringify(session);
  await writeFile(file, content);
  assert.equal(await store.load(alias), undefined);
  assert.deepEqual(await store.list(), [session]);
  assert.deepEqual((await store.searchSnapshot!(workspace)).sessions, [session]);
  assert.equal(await store.mutate!(alias, () => { throw new Error("Mutation callback must not run."); }), undefined);
  await assert.rejects(store.removeOwned!(alias, workspace), /unavailable/);
  assert.equal(await readFile(file, "utf8"), content);
  assert.deepEqual(await store.load(id), session);
});

test("persisted noncanonical record IDs fail closed even under a canonical filename", async (t) => {
  const { directory, store, session } = await fixture(t);
  for (const variant of variants) {
    await writeFile(join(directory, `${id}.json`), JSON.stringify({ ...session, id: variant }));
    assert.equal(await store.load(id), undefined);
    assert.deepEqual(await store.list(), []);
  }
});
