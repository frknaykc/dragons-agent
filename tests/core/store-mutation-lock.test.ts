import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { createMemoryStore, memoryRevision } from "../../dist/memory.js";
import { SkillManager } from "../../dist/skill-management.js";
import { SkillHub } from "../../dist/skill-hub.js";
import { withStoreMutationLock } from "../../dist/store-mutation-lock.js";

const document = "---\nname: Review\ndescription: Review changes\n---\nInspect changes.\n";

test("memory writers share a filesystem lock across instances and processes; reads remain non-mutating", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-memory-lock-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const first = createMemoryStore(root);
  const second = createMemoryStore(root);
  const memory = await first.add("Original.");
  const suggestion = await second.suggest({ body: "Pending.", scope: { kind: "USER" } });
  await withStoreMutationLock(root, ".memory.lock", async () => {
    assert.equal((await second.get(memory.id))?.body, "Original.");
    for (const action of [() => second.add("Other."), () => second.update(memory.id, { body: "Other." }),
      () => second.delete(memory.id), () => second.expire(memory.id, "2000-01-01T00:00:00.000Z"),
      () => second.cleanup(), () => second.acceptSuggestion(suggestion.id)]) await assert.rejects(action(), /busy/);
    const source = `import { createMemoryStore } from ${JSON.stringify(new URL("../../dist/memory.js", import.meta.url).href)};
      try { await createMemoryStore(process.argv[1]).add("Child."); process.exitCode = 1; }
      catch (error) { if (!/busy/.test(error.message)) throw error; }`;
    await promisify(execFile)(process.execPath, ["--input-type=module", "-e", source, root]);
  });
  await second.update(memory.id, { body: "Newer." });
  await assert.rejects(first.update(memory.id, { body: "Stale." }, undefined, memoryRevision(memory)), /changed/);
  await assert.rejects(first.delete(memory.id, undefined, memoryRevision(memory)), /changed/);
  assert.equal((await first.get(memory.id))?.body, "Newer.");
  assert.ok(await second.acceptSuggestion(suggestion.id));
});

test("skill management and hub mutations use the same root lock", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-skill-lock-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manager = new SkillManager(root);
  const hub = new SkillHub(root);
  const skill = await manager.create("review", document);
  await hub.install("bundled", "quick-notes", "1.0.0");
  await withStoreMutationLock(root, ".skills.lock", async () => {
    for (const action of [() => manager.create("other", document), () => manager.edit("review", document, skill.digest),
      () => manager.delete("review", skill.digest), () => manager.archive("review", skill.digest),
      () => hub.update("bundled", "quick-notes", "1.1.0"), () => hub.remove("quick-notes"),
      () => hub.install("bundled", "quick-notes", "1.0.0")]) await assert.rejects(action(), /busy/);
  });
  await manager.edit("review", document + "More.\n", skill.digest);
  await hub.update("bundled", "quick-notes", "1.1.0");
});

test("mutation locks release on failure but never take over abandoned or linked locks", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-lock-lifecycle-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await assert.rejects(withStoreMutationLock(root, ".lock", async () => { throw new Error("Fixture failure"); }), /Fixture/);
  assert.equal(await withStoreMutationLock(root, ".lock", async () => 1), 1);
  const path = join(root, ".lock");
  await writeFile(path, "abandoned");
  await assert.rejects(withStoreMutationLock(root, ".lock", async () => assert.fail()), /busy/);
  assert.equal(await readFile(path, "utf8"), "abandoned");
  await rm(path);
  await mkdir(join(root, "outside"));
  await writeFile(join(root, "outside", "sentinel"), "unchanged");
  await symlink(join(root, "outside", "sentinel"), path);
  await assert.rejects(withStoreMutationLock(root, ".lock", async () => assert.fail()), /busy/);
  assert.equal(await readFile(join(root, "outside", "sentinel"), "utf8"), "unchanged");
});
