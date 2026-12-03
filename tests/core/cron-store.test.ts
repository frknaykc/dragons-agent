import assert from "node:assert/strict";
import fs, { link, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { CronScheduler } from "../../dist/cron-scheduler.js";
import { createFileCronTaskStore } from "../../dist/cron-store.js";

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "dragons-cron-store-"));
  const store = createFileCronTaskStore(directory);
  const scheduler = new CronScheduler({ store, run: async () => {}, now: () => new Date("2027-01-01T00:00:00.000Z") });
  const task = await scheduler.create({ workingDirectory: directory, prompt: "Read status", schedule: { kind: "once", at: "2027-01-02T00:00:00.000Z" } });
  return { directory, store, task, path: join(directory, `${task.id}.json`) };
}

test("cron store reads wait for an in-process atomic replacement", async (t) => {
  const f = await fixture();
  const rename = fs.rename;
  let entered!: () => void;
  const replacing = new Promise<void>((resolve) => { entered = resolve; });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let saving: ReturnType<typeof f.store.save> | undefined;
  let reading: ReturnType<typeof f.store.load> | undefined;
  let listing: ReturnType<typeof f.store.list> | undefined;
  try {
    t.mock.method(fs, "rename", async (from: Parameters<typeof rename>[0], to: Parameters<typeof rename>[1]) => {
      if (to === f.path) { entered(); await gate; }
      return rename(from, to);
    });
    syncBuiltinESMExports();
    saving = f.store.save(f.task, f.task.revision);
    await replacing;
    let readSettled = false;
    let listSettled = false;
    reading = f.store.load(f.task.id).finally(() => { readSettled = true; });
    listing = f.store.list().finally(() => { listSettled = true; });
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    assert.equal(readSettled, false, "load must not race its own store's rename");
    assert.equal(listSettled, false, "list must not omit a task during its own store's rename");
    release();
    const [saved, loaded, listed] = await Promise.all([saving, reading, listing]);
    assert.deepEqual(loaded, saved);
    assert.deepEqual(listed, [saved]);
  } finally {
    release();
    await Promise.allSettled([saving, reading, listing]);
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await rm(f.directory, { recursive: true, force: true });
  }
});

test("cron store serializes competing revisions and recovers its queue after rejection", async () => {
  const f = await fixture();
  try {
    const results = await Promise.allSettled([
      f.store.save(f.task, f.task.revision),
      f.store.save(f.task, f.task.revision),
    ]);
    assert.equal(results[0]!.status, "fulfilled");
    assert.equal(results[1]!.status, "rejected");
    if (results[1]!.status === "rejected") assert.match(String(results[1]!.reason), /changed before save/);
    const saved = (await f.store.load(f.task.id))!;
    assert.equal(saved.revision, f.task.revision + 1);
    const deleting = f.store.delete(saved.id, saved.revision);
    const reading = f.store.load(saved.id);
    assert.equal(await deleting, true);
    assert.equal(await reading, undefined);
    assert.deepEqual(await f.store.list(), []);
  } finally { await rm(f.directory, { recursive: true, force: true }); }
});

test("cron store keeps unsafe-file and abandoned-lock rejection after queued failures", async () => {
  const f = await fixture();
  const external = join(f.directory, "external");
  try {
    const original = await readFile(f.path, "utf8");
    await writeFile(external, original);
    for (const kind of ["symlink", "hardlink", "oversized"] as const) {
      await rm(f.path, { force: true });
      if (kind === "symlink") await symlink(external, f.path);
      else if (kind === "hardlink") await link(external, f.path);
      else await writeFile(f.path, "x".repeat(12_001));
      await assert.rejects(f.store.load(f.task.id), /Unsafe cron task file/);
      await assert.rejects(f.store.save(f.task, f.task.revision), /Unsafe cron task file/);
      assert.deepEqual(await f.store.list(), []);
      assert.equal(await readFile(external, "utf8"), original);
    }
    await rm(f.path);
    await writeFile(f.path, original);
    const lock = join(f.directory, ".cron-store.lock");
    await writeFile(lock, "operator recovery required");
    await assert.rejects(f.store.save(f.task, f.task.revision), /abandoned lock/);
    assert.equal(await readFile(lock, "utf8"), "operator recovery required");
    await rm(lock);
    assert.equal((await f.store.save(f.task, f.task.revision)).revision, f.task.revision + 1);
  } finally { await rm(f.directory, { recursive: true, force: true }); }
});
