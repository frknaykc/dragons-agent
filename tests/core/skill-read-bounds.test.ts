import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs, { appendFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { runCronCommand } from "../../dist/cli/cron-commands.js";
import { createReadOnlyCronRunner } from "../../dist/cron-runner.js";
import { CronScheduler } from "../../dist/cron-scheduler.js";
import { createFileCronTaskStore, cronWorkspaceDirectory } from "../../dist/cron-store.js";
import { createDesktopCronService, type DesktopCronService } from "../../dist/desktop/cron-service.js";
import { activateSkill, createSkillsContext, listSkills, readSkill } from "../../dist/skills.js";
import { SkillManager } from "../../dist/skill-management.js";

const header = "---\nname: Review\ndescription: Review changes.\n---\n";
const cap = 16_384;

async function fixture(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-skill-read-bounds-")));
  await mkdir(join(root, "review"));
  return root;
}

test("USER reads, discovery and activation enforce the default file byte cap", async () => {
  const root = await fixture();
  try {
    const path = join(root, "review", "SKILL.md");
    await writeFile(path, header + "x".repeat(cap - Buffer.byteLength(header)));
    assert.equal((await readSkill(root, "review")).id, "review");
    for (const maximumFileBytes of [0, -1, 1.5, NaN, Infinity, cap + 1]) {
      await assert.rejects(readSkill(root, "review", { maximumFileBytes }), /Invalid skill file byte limit/);
    }
    await appendFile(path, "x");
    await assert.rejects(readSkill(root, "review"), /maximum file size/);
    await assert.rejects(activateSkill(root, [], "review"), /maximum file size/);
    assert.deepEqual(await listSkills(root), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("runtime context rejects oversized USER bytes before digest matching, including legacy references", async () => {
  const root = await fixture();
  try {
    const raw = header + "é".repeat(9_000);
    await writeFile(join(root, "review", "SKILL.md"), raw);
    for (const digest of [createHash("sha256").update(raw).digest("hex"), "a".repeat(64)]) {
      const context = await createSkillsContext(root, [{ id: "review", digest, order: 1 }]);
      assert.equal(context.skills.length, 0);
      assert.deepEqual(context.notices, ["Skill review is invalid; not applied."]);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("default USER reads keep a bounded buffer if the file grows during short reads", async (t) => {
  const root = await fixture();
  const path = join(root, "review", "SKILL.md");
  const openFile = fs.open;
  let used = 0;
  let closed = false;
  try {
    await writeFile(path, header + "Small body.");
    t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      const file = await openFile(...args);
      if (args[0] !== path) return file;
      const read = file.read.bind(file);
      const close = file.close.bind(file);
      t.mock.method(file, "read", async (buffer: Buffer, offset: number, length: number, position: number) => {
        assert.ok(buffer.byteLength <= cap + 1);
        assert.ok(length <= cap + 1 - used);
        if (!used) await appendFile(path, "x".repeat(100_000));
        const result = await read(buffer, offset, Math.min(length, 1_000), position);
        used += result.bytesRead;
        return result;
      });
      t.mock.method(file, "close", async () => { await close(); closed = true; });
      return file;
    });
    syncBuiltinESMExports();
    await assert.rejects(readSkill(root, "review"), /maximum file size/);
    assert.equal(used, cap + 1);
    assert.equal(closed, true);
  } finally {
    t.mock.restoreAll(); syncBuiltinESMExports();
    await rm(root, { recursive: true, force: true });
  }
});

test("authoring inspection bounds the first read even if the installed document grows after stat", async (t) => {
  const root = await fixture();
  const path = join(root, "review", "SKILL.md");
  const openFile = fs.open;
  let injected = false;
  try {
    await writeFile(path, header + "Small body.");
    t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      const handle = await openFile(...args);
      if (args[0] !== path || injected) return handle;
      const stat = handle.stat.bind(handle);
      t.mock.method(handle, "stat", async () => {
        const prior = await stat();
        if (!injected) { injected = true; await appendFile(path, "x".repeat(cap * 2)); }
        return prior;
      });
      t.mock.method(handle, "readFile", () => assert.fail("Unbounded read of growing skill"));
      return handle;
    });
    syncBuiltinESMExports();
    await assert.rejects(new SkillManager(root).validate("review"), /changed during validation|exceeds the maximum file size/);
    assert.equal(injected, true);
  } finally {
    t.mock.restoreAll(); syncBuiltinESMExports();
    await rm(root, { recursive: true, force: true });
  }
});

test("Desktop and CLI cron admission reject oversized USER skills without creating tasks", async () => {
  const root = await fixture();
  let service: DesktopCronService | undefined;
  try {
    await writeFile(join(root, "review", "SKILL.md"), header + "x".repeat(cap));
    const cronRoot = join(root, "cron");
    const createModel = () => { throw new Error("No model call is permitted."); };
    service = await createDesktopCronService({ profileCronRoot: cronRoot, workingDirectory: root,
      skillsDirectory: root, createModel });
    for (const action of ["add", "once"] as const) {
      const command = { kind: "cron" as const, action,
        expression: action === "add" ? "0 * * * *" : "2099-01-01T00:00:00.000Z",
        prompt: "Read status", skill: { scope: "USER" as const, id: "review" } };
      await assert.rejects(service.command(command), /maximum file size/);
      await assert.rejects(runCronCommand({ command, directory: cronRoot, workingDirectory: root,
        skillsDirectory: root, createModel, write: () => assert.fail("Must not announce task creation.") }), /maximum file size/);
    }
    assert.deepEqual(await service.list(), []);
    assert.deepEqual(await createFileCronTaskStore(cronWorkspaceDirectory(cronRoot, root)).list(), []);
  } finally { await service?.close(); await rm(root, { recursive: true, force: true }); }
});

test("cron runner refuses legacy oversized pinned USER skills without a model call", async () => {
  const root = await fixture();
  try {
    const raw = header + "x".repeat(cap);
    await writeFile(join(root, "review", "SKILL.md"), raw);
    const scheduler = new CronScheduler({ store: createFileCronTaskStore(join(root, "tasks")), run: async () => {} });
    const task = await scheduler.create({ workingDirectory: root, prompt: "Read status",
      schedule: { kind: "once", at: "2099-01-01T00:00:00.000Z" },
      skill: { id: "review", scope: "USER", digest: createHash("sha256").update(raw).digest("hex") } });
    let calls = 0;
    const run = createReadOnlyCronRunner({ workingDirectory: root, skillsDirectory: root,
      createModel: () => { calls += 1; return { async respond() { return { responseId: "done", text: "done", toolCalls: [] }; } }; } });
    await assert.rejects(run(task, new AbortController().signal), /pinned skill is missing, changed or invalid/);
    assert.equal(calls, 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});
