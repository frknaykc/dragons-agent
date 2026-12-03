import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDesktopCronService, type DesktopCronService } from "../../dist/desktop/cron-service.js";
import { cronWorkspaceDirectory, createFileCronTaskStore } from "../../dist/cron-store.js";
import { CronScheduler } from "../../dist/cron-scheduler.js";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "dragons-schedule-history-"));
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  const options = { profileCronRoot: join(root, "cron"), workingDirectory: workspace, skillsDirectory: join(root, "skills"),
    now: () => new Date("2027-01-01T00:00:00.000Z"), modelLabel: "fixture/read-only" };
  return { root, options };
}

test("schedule history records actual READ runs, redacts before persistence, caps ten and survives restart", async () => {
  const { root, options } = await fixture();
  let service: DesktopCronService | undefined;
  try {
    let calls = 0;
    const createModel = () => ({ async respond(request: Parameters<import("../../dist/agent.js").AgentModel["respond"]>[0]) {
      calls++;
      assert.ok(request.tools.every((tool) => tool.operation === "READ"));
      return { responseId: "fixture", text: "Report token=private-value\n" + "read result ".repeat(500), toolCalls: [] };
    } });
    service = await createDesktopCronService({ ...options, createModel });
    await service.command({ action: "add", expression: "0 * * * *", prompt: "Read the workspace" });
    const id = (await service.list())[0]!.id;
    for (let run = 0; run < 12; run++) await service.command({ action: "trigger", id });
    const detail = await service.detail(id);
    assert.equal(calls, 12);
    assert.equal(detail?.recentRuns?.length, 10);
    assert.equal(detail?.recentRuns?.[0]?.status, "succeeded");
    assert.equal(detail?.recentRuns?.[0]?.model, "fixture/read-only");
    assert.ok(detail!.recentRuns!.every((run) => run.durationMs! >= 0 && Buffer.byteLength(run.report!) <= 1024));
    assert.doesNotMatch(JSON.stringify(detail), /private-value|Read the workspace/);
    const path = join(cronWorkspaceDirectory(options.profileCronRoot, await realpath(options.workingDirectory)), "desktop-history.json");
    assert.doesNotMatch(await readFile(path, "utf8"), /private-value/);
    assert.ok(Buffer.byteLength(JSON.stringify(await service.list({ includeHistory: true }))) < 3_000_000);
    await service.close();
    service = await createDesktopCronService({ ...options, createModel });
    assert.deepEqual((await service.detail(id))?.recentRuns, detail?.recentRuns);
    assert.equal(calls, 12, "restart does not replay completed work");
    await assert.rejects(service.detail("../outside"), /Invalid/);
    await service.close();
    await assert.rejects(service.detail(id), /closed/);
  } finally { await service?.close(); await rm(root, { recursive: true, force: true }); }
});

test("finished one-time retry creates a new paused task without reactivating the original", async () => {
  const { root, options } = await fixture();
  let service: DesktopCronService | undefined;
  try {
    const workspace = await realpath(options.workingDirectory);
    const store = createFileCronTaskStore(cronWorkspaceDirectory(options.profileCronRoot, workspace));
    const creator = new CronScheduler({ store, run: async () => {}, now: options.now });
    const task = await creator.create({ workingDirectory: workspace, prompt: "Read status", schedule: { kind: "once", at: "2027-01-01T00:01:00.000Z" } });
    let failed = true;
    let calls = 0;
    service = await createDesktopCronService({ ...options, now: () => new Date("2027-01-01T00:01:01.000Z"), createModel: () => ({ async respond() {
      calls++;
      if (failed) throw new Error("Scheduled run failed");
      return { responseId: "retried", text: "Retry completed", toolCalls: [] };
    } }) });
    for (let attempt = 0; attempt < 100 && (await service.detail(task.id))?.recentRuns?.[0]?.status !== "failed"; attempt++)
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    assert.equal((await service.detail(task.id))?.state, "finished");
    failed = false;
    const result = await service.command({ action: "retry", id: task.id });
    assert.match(result, /retained paused/);
    const tasks = await service.list({ includeHistory: true });
    assert.equal(tasks.length, 2);
    assert.equal(tasks.find((entry) => entry.id === task.id)?.state, "finished");
    const retry = tasks.find((entry) => entry.id !== task.id)!;
    assert.equal(retry.state, "paused");
    assert.equal(retry.nextRunAt, undefined);
    assert.equal(retry.recentRuns?.[0]?.status, "succeeded");
    assert.equal(calls, 2);
  } finally { await service?.close(); await rm(root, { recursive: true, force: true }); }
});

test("history rejects corrupt, oversized and linked files and recovers running records without replay", async () => {
  const { root, options } = await fixture();
  let service: DesktopCronService | undefined;
  try {
    service = await createDesktopCronService({ ...options, createModel: () => { throw new Error("Must not run"); } });
    await service.command({ action: "add", expression: "0 * * * *", prompt: "Read status" });
    const id = (await service.list())[0]!.id;
    await service.close();
    const path = join(cronWorkspaceDirectory(options.profileCronRoot, await realpath(options.workingDirectory)), "desktop-history.json");
    await writeFile(path, JSON.stringify({ [id]: [{ id: "00000000-0000-0000-0000-000000000001", status: "running", startedAt: options.now().toISOString() }] }));
    service = await createDesktopCronService({ ...options, createModel: () => { throw new Error("Must not replay"); } });
    assert.equal((await service.detail(id))?.recentRuns?.[0]?.status, "interrupted");
    assert.equal((await service.detail(id))?.recentRuns?.[0]?.durationMs, undefined);
    await service.close();
    await writeFile(path, JSON.stringify({ [id]: [{ status: "invented" }] }));
    await assert.rejects(createDesktopCronService({ ...options, createModel: () => { throw new Error("Must not run"); } }), /Invalid schedule history/);
    await writeFile(path, "x".repeat(4_000_001));
    await assert.rejects(createDesktopCronService({ ...options, createModel: () => { throw new Error("Must not run"); } }), /Unsafe schedule history/);
    await rm(path);
    const external = join(root, "external.json");
    await writeFile(external, "{}");
    await symlink(external, path);
    await assert.rejects(createDesktopCronService({ ...options, createModel: () => { throw new Error("Must not run"); } }), /Unsafe schedule history/);
    assert.equal(await readFile(external, "utf8"), "{}");
  } finally { await service?.close(); await rm(root, { recursive: true, force: true }); }
});

test("shutdown persists cancellation and never records a late report", async () => {
  const { root, options } = await fixture();
  let service: DesktopCronService | undefined;
  try {
    let entered!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    service = await createDesktopCronService({ ...options, createModel: () => ({ async respond(request) {
      entered();
      await new Promise<void>((resolve) => request.signal?.addEventListener("abort", () => resolve(), { once: true }));
      return { responseId: "late", text: "late report must not persist", toolCalls: [] };
    } }) });
    await service.command({ action: "add", expression: "0 * * * *", prompt: "Read status" });
    const id = (await service.list())[0]!.id;
    const triggered = service.command({ action: "trigger", id });
    await started;
    assert.equal((await service.detail(id))?.recentRuns?.[0]?.status, "running");
    await service.close();
    await triggered;
    service = await createDesktopCronService({ ...options, createModel: () => { throw new Error("Must not replay"); } });
    const run = (await service.detail(id))?.recentRuns?.[0];
    assert.equal(run?.status, "cancelled");
    assert.equal(run?.report, undefined);
    assert.ok(run?.finishedAt);
  } finally { await service?.close(); await rm(root, { recursive: true, force: true }); }
});

test("an unavailable history writer prevents model execution without creating a running record", async () => {
  const { root, options } = await fixture();
  let service: DesktopCronService | undefined;
  try {
    let calls = 0;
    service = await createDesktopCronService({ ...options, createModel: () => { calls++; throw new Error("Must not run"); } });
    await service.command({ action: "add", expression: "0 * * * *", prompt: "Read status" });
    const id = (await service.list())[0]!.id;
    const directory = cronWorkspaceDirectory(options.profileCronRoot, await realpath(options.workingDirectory));
    await writeFile(join(directory, ".desktop-history.lock"), "operator recovery required");
    await assert.rejects(service.command({ action: "trigger", id }));
    assert.equal(calls, 0);
    assert.deepEqual((await service.detail(id))?.recentRuns, []);
  } finally { await service?.close(); await rm(root, { recursive: true, force: true }); }
});

test("failed run exposes redacted error and explicit retry records a separate real execution", async () => {
  const { root, options } = await fixture();
  let service: DesktopCronService | undefined;
  try {
    let fail = true;
    service = await createDesktopCronService({ ...options, createModel: () => ({ async respond() {
      if (fail) throw new Error("Provider failed: password=private-error");
      return { responseId: "ok", text: "Recovered", toolCalls: [] };
    } }) });
    await service.command({ action: "once", expression: "2027-01-02T00:00:00.000Z", prompt: "Read status" });
    const id = (await service.list())[0]!.id;
    await assert.rejects(service.command({ action: "trigger", id }));
    assert.equal((await service.detail(id))?.recentRuns?.[0]?.status, "failed");
    assert.doesNotMatch(JSON.stringify(await service.detail(id)), /private-error/);
    fail = false;
    await service.command({ action: "retry", id });
    assert.deepEqual((await service.detail(id))?.recentRuns?.map((run) => run.status), ["succeeded", "failed"]);
    await service.command({ action: "pause", id });
    assert.equal((await service.detail(id))?.state, "paused");
    await service.command({ action: "resume", id });
    assert.equal((await service.detail(id))?.state, "active");
  } finally { await service?.close(); await rm(root, { recursive: true, force: true }); }
});
