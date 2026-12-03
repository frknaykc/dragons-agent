import assert from "node:assert/strict";
import fs, { lstat, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { main } from "../../dist/cli.js";
import { createSessionStore } from "../../dist/session-store.js";

const missingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "session-deletion-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "sessions"); const store = createSessionStore(directory);
  const session = await store.create({ workingDirectory: root, provider: "local", model: "fixture" });
  const path = join(directory, `${session.id}.json`);
  let output = "";
  const cli = () => main(["session", "delete", session.id], {
    sessionStore: store, configPath: join(root, "config.json"), write: text => { output += text; },
  });
  return { root, directory, store, session, path, cli, output: () => output };
}

test("C3 invalid/missing deletion preserves compatibility without creating a session root", async t => {
  const root = await mkdtemp(join(tmpdir(), "session-deletion-missing-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "absent"); const store = createSessionStore(directory);
  assert.equal(await store.delete("../invalid"), false);
  assert.equal(await store.delete(missingId), true, "legacy idempotent absent deletion");
  assert.equal(await store.load(missingId), undefined);
  await assert.rejects(store.removeOwned!("invalid", root), /Invalid Dragons session ID/);
  await assert.rejects(store.removeOwned!(missingId, root), /unavailable/);
  await assert.rejects(lstat(directory), { code: "ENOENT" });
});

for (const purpose of ["execution", "mutation", "completion"] as const) {
  test(`C3 both deletion APIs preserve bytes and ownership while ${purpose} is held`, async t => {
    const f = await fixture(t); const before = await readFile(f.path, "utf8");
    const lock = join(f.directory, `.${f.session.id}${purpose === "execution" ? ".execution" : purpose === "completion" ? ".learning-completion" : ""}.lock`);
    let finish!: () => void; let pending: Promise<unknown> | undefined; let release: (() => Promise<void>) | undefined;
    if (purpose === "execution") release = await f.store.acquireExecution!(f.session.id);
    else if (purpose === "mutation") {
      let entered!: () => void; const ready = new Promise<void>(r => { entered = r; });
      const gate = new Promise<void>(r => { finish = r; });
      pending = f.store.mutate!(f.session.id, async current => { entered(); await gate; return { ...current, model: "updated" }; });
      await ready;
    } else await writeFile(lock, "", { flag: "wx", mode: 0o600 });
    try {
      const ownership = await readFile(lock);
      assert.equal(await f.store.delete(f.session.id), false);
      await assert.rejects(f.store.removeOwned!(f.session.id, f.root), /busy/i);
      await assert.rejects(f.cli(), /delete|busy/i); assert.doesNotMatch(f.output(), /Deleted session:/);
      assert.equal(await readFile(f.path, "utf8"), before);
      assert.deepEqual(await readFile(lock), ownership);
    } finally { finish?.(); await pending; await release?.(); }
    if (purpose === "completion") return; // Never auto-reclaim an abandoned completion reservation.
    assert.ok(await f.store.load(f.session.id));
    assert.equal(await f.store.delete(f.session.id), true);
    await assert.rejects(readFile(f.path), { code: "ENOENT" });
    assert.equal(await f.store.delete(f.session.id), true);
    assert.deepEqual(await readdir(f.directory), []);
  });
}

for (const failure of ["false", "throw"] as const) {
  test(`C3 CLI never reports deletion success when a store returns ${failure}`, async t => {
    const f = await fixture(t); const before = await readFile(f.path, "utf8");
    f.store.delete = async () => { if (failure === "throw") throw new Error("fixture deletion denied"); return false; };
    await assert.rejects(f.cli(), /delete|deletion/i);
    assert.doesNotMatch(f.output(), /Deleted session:/);
    assert.equal(await readFile(f.path, "utf8"), before);
  });
}

test("C3 real unlink failure is false/rejected, never CLI success; unlocked deletion succeeds", async t => {
  const f = await fixture(t); const before = await readFile(f.path, "utf8"); const original = fs.rm;
  t.mock.method(fs, "rm", async (...args: Parameters<typeof fs.rm>) => {
    if (String(args[0]) === f.path) throw new Error("fixture unlink denied");
    return original(...args);
  });
  syncBuiltinESMExports();
  try {
    assert.equal(await f.store.delete(f.session.id), false);
    await assert.rejects(f.store.removeOwned!(f.session.id, f.root), /unlink denied/);
    await assert.rejects(f.cli(), /delete/i); assert.doesNotMatch(f.output(), /Deleted session:/);
    assert.equal(await readFile(f.path, "utf8"), before);
    assert.deepEqual(await readdir(f.directory), [`${f.session.id}.json`]);
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  await f.cli(); assert.match(f.output(), /Deleted session:/);
  await assert.rejects(readFile(f.path), { code: "ENOENT" });
});

test("C3 owned deletion retains workspace guard and both APIs retain missing behavior", async t => {
  const f = await fixture(t); const before = await readFile(f.path, "utf8");
  for (const workspace of [join(f.root, "other"), "", undefined, null]) {
    await assert.rejects(f.store.removeOwned!(f.session.id, workspace as string), /unavailable/);
  }
  assert.equal(await readFile(f.path, "utf8"), before);
  assert.equal(await f.store.removeOwned!(f.session.id, f.root), true);
  await assert.rejects(f.store.removeOwned!(f.session.id, f.root), /unavailable/);
  assert.equal(await f.store.delete(f.session.id), true);
  assert.deepEqual(await readdir(f.directory), []);
});
