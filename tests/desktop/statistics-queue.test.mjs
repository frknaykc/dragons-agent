import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nextTick } from "node:process";
import test from "node:test";
import { createStatisticsReader, StaleStatisticsCursor } from "../../dist/desktop/statistics-service.js";
import { createProfileUsage } from "../../dist/profile-usage.js";
import { SkillLearningStorage } from "../../dist/skill-learning-storage.js";

async function fixture(t, read, catalog) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "statistics-queue-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sessions = join(root, "sessions");
  await mkdir(sessions);
  if (catalog !== undefined) await writeFile(join(sessions, ".project-memberships-v1"), catalog);
  return createStatisticsReader(root, sessions, { ...createProfileUsage(root), read }, new Set(["local"]));
}

// Check after promise continuations drain, before another filesystem callback can run.
const checkpoint = () => new Promise(resolve => nextTick(resolve));
const observed = promise => promise.then(() => assert.fail("expected a read error"), error => error);

test("a failed project ledger does not admit a fifth read before membership I/O drains", async t => {
  let calls = 0;
  const failed = new Error("ledger unavailable");
  const reader = await fixture(t, async () => { calls++; throw failed; });
  const requests = Array.from({ length: 7 }, () => observed(reader.projects()));
  try {
    await assert.rejects(reader.projects(), /limit/);
    await checkpoint();
    assert.equal(calls, 4);
  } finally {
    const errors = await Promise.all(requests);
    reader.close();
    assert.ok(errors.every(error => error === failed));
    assert.equal(calls, 7);
  }
});

test("a corrupt project catalog does not release slots held by unfinished ledger reads", async t => {
  const invalidCatalog = "not-json: statistics queue fixture";
  const parsed = Promise.withResolvers();
  const parse = JSON.parse;
  let failures = 0;
  t.mock.method(JSON, "parse", (input, ...rest) => {
    if (input === invalidCatalog && ++failures === 4) parsed.resolve();
    return parse(input, ...rest);
  });
  const gate = Promise.withResolvers();
  let calls = 0;
  const reader = await fixture(t, () => { calls++; return gate.promise; }, invalidCatalog);
  const reads = Array.from({ length: 5 }, () => observed(reader.projects()));
  try {
    await parsed.promise;
    await checkpoint();
    assert.equal(calls, 4);
    gate.resolve({ events: [] });
    assert.ok((await Promise.all(reads)).every(error => error instanceof SyntaxError));
    assert.equal(calls, 5);
  } finally {
    gate.resolve({ events: [] });
    reader.close();
    await Promise.all(reads);
  }
});

for (const action of ["invalidate", "close"]) {
  test(`failed summary branches keep their slots through ${action} until ledger reads settle`, async t => {
    const gates = [];
    const failed = new Error("skill evidence unavailable");
    t.mock.method(SkillLearningStorage.prototype, "read", async () => { throw failed; });
    const reader = await fixture(t, () => {
      const gate = Promise.withResolvers();
      gates.push(gate);
      return gate.promise;
    });
    const active = Array.from({ length: 4 }, () => observed(reader.summary()));
    const waiting = Array.from({ length: 3 }, () => observed(reader.summary()));
    let next;
    try {
      await assert.rejects(reader.summary(), /limit/);
      await checkpoint();
      assert.equal(gates.length, 4);
      reader[action]();
      assert.ok((await Promise.all(waiting)).every(error => error instanceof StaleStatisticsCursor));
      next = observed(reader.summary());
      await checkpoint();
      assert.equal(gates.length, 4);
      if (action === "invalidate") {
        gates[0].resolve({ events: [] });
        await active[0];
        assert.equal(gates.length, 5);
      } else {
        assert.ok(await next instanceof StaleStatisticsCursor);
      }
    } finally {
      reader.close();
      for (const gate of gates) gate.resolve({ events: [] });
      await Promise.all([...active, ...waiting, next]);
    }
  });
}
