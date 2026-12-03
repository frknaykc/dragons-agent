import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, realpath, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { AgentModel } from "../agent.js";
import { createReadOnlyCronRunner } from "../cron-runner.js";
import { CronScheduler, type CronTask } from "../cron-scheduler.js";
import { createFileCronTaskStore, cronWorkspaceDirectory } from "../cron-store.js";
import { retryPersistentJobRename } from "../persistent-job-rename.js";
import { redactStoredText } from "../runtime-redaction.js";
import { readProjectSkill, readSkill } from "../skills.js";

export type DesktopCronCommand =
  | { action: "list" | "status" }
  | { action: "pause" | "resume" | "trigger" | "retry" | "remove"; id: string }
  | { action: "add" | "once"; expression: string; prompt: string; skill?: { scope: "USER" | "PROJECT"; id: string } };

export type DesktopCronExecution = {
  id: string;
  startedAt: string;
  status: "running" | "succeeded" | "failed" | "cancelled" | "interrupted";
  finishedAt?: string;
  durationMs?: number;
  model?: string;
  report?: string;
  error?: string;
};
export type DesktopCronTaskSummary = {
  id: string; state: "active" | "paused" | "finished"; kind: "cron" | "once"; nextRunAt?: string;
  schedule?: string; lastRunAt?: string; recentRuns?: DesktopCronExecution[];
};
export type DesktopCronService = {
  command(command: DesktopCronCommand): Promise<string>;
  /** Legacy metadata stays prompt-free; rich history is an explicit host opt-in. */
  list(options?: { includeHistory?: boolean }): Promise<DesktopCronTaskSummary[]>;
  detail(id: string): Promise<DesktopCronTaskSummary | undefined>;
  close(): Promise<void>;
};

const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const HISTORY_BYTES = 4_000_000;
const LIST_BYTES = 3_000_000;
type History = Record<string, DesktopCronExecution[]>;
function safeText(text: string, bytes: number): string {
  const safe = redactStoredText(text).replace(/\[REDACTED\]\]+/g, "[REDACTED]")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
  // Bound the serialized representation too, including escaped newlines and quotes.
  // Decode complete code points only. Redact before truncation, never the reverse.
  let result = Buffer.from(safe).subarray(0, bytes).toString("utf8").replace(/\ufffd$/u, "");
  while (Buffer.byteLength(JSON.stringify(result)) > bytes) {
    result = result.slice(0, Math.max(0, Math.floor(result.length * (bytes - 2) / Buffer.byteLength(JSON.stringify(result))))).replace(/[\ud800-\udbff]$/u, "");
  }
  return result;
}
function validTime(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
function validateHistory(value: unknown): asserts value is History {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length > 128) throw new Error("Invalid schedule history.");
  for (const [id, runs] of Object.entries(value)) {
    if (!ID.test(id) || !Array.isArray(runs) || runs.length > 10) throw new Error("Invalid schedule history.");
    const ids = new Set<string>();
    for (const run of runs) {
      if (!run || typeof run !== "object" || Array.isArray(run)
        || Object.keys(run).some((key) => !["id", "startedAt", "status", "finishedAt", "durationMs", "model", "report", "error"].includes(key))
        || typeof run.id !== "string" || !ID.test(run.id) || ids.has(run.id) || !validTime(run.startedAt)
        || !["running", "succeeded", "failed", "cancelled", "interrupted"].includes(run.status)
        || (run.finishedAt !== undefined && !validTime(run.finishedAt))
        || (run.durationMs !== undefined && (!Number.isSafeInteger(run.durationMs) || run.durationMs < 0))
        || (["model", "report", "error"] as const).some((key) => run[key] !== undefined
          && (typeof run[key] !== "string" || Buffer.byteLength(run[key]) > ({ model: 128, report: 1024, error: 512 })[key])))
        throw new Error("Invalid schedule history.");
      ids.add(run.id);
      for (const key of ["model", "report", "error"] as const) if (run[key] !== undefined) run[key] = safeText(run[key], { model: 128, report: 1024, error: 512 }[key]);
    }
  }
}

/** Same app-owned atomic replacement discipline as the cron store; never follows a named history link. */
async function historyDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const entry = await lstat(directory);
  if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error("Unsafe schedule history directory.");
}
async function loadHistory(directory: string): Promise<History> {
  await historyDirectory(directory);
  let handle;
  try {
    const path = join(directory, "desktop-history.json");
    const named = await lstat(path);
    if (!named.isFile() || named.isSymbolicLink() || named.nlink !== 1 || named.size > HISTORY_BYTES) throw new Error("Unsafe schedule history file.");
    handle = await open(path, "r");
    const opened = await handle.stat();
    if (opened.dev !== named.dev || opened.ino !== named.ino || opened.size > HISTORY_BYTES) throw new Error("Schedule history changed during read.");
    const buffer = Buffer.alloc(HISTORY_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > HISTORY_BYTES) throw new Error("Schedule history exceeds its byte limit.");
    const value: unknown = JSON.parse(buffer.subarray(0, bytesRead).toString("utf8"));
    validateHistory(value);
    return value;
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  } finally { await handle?.close(); }
}

/** Main-process-owned scheduler. No paths, model factories, or approvals originate from the renderer. */
export async function createDesktopCronService(options: {
  profileCronRoot: string;
  workingDirectory: string;
  skillsDirectory: string;
  createModel: () => AgentModel;
  /** Trusted configuration label, not inferred from model output. */
  modelLabel?: string;
  now?: () => Date;
  intervalMs?: number;
}): Promise<DesktopCronService> {
  const workspace = await realpath(options.workingDirectory);
  const directory = cronWorkspaceDirectory(options.profileCronRoot, workspace);
  const store = createFileCronTaskStore(directory);
  const history = await loadHistory(directory);
  const existing = new Set((await store.list()).map((task) => task.id));
  for (const id of Object.keys(history)) {
    if (!existing.has(id)) { delete history[id]; continue; }
    for (const run of history[id]!) if (run.status === "running") {
      run.status = "interrupted";
      run.error = "The prior process ended without recording a result. No automatic retry was made.";
    }
  }
  let writes = Promise.resolve();
  function persist(): Promise<void> {
    const text = JSON.stringify(history);
    if (Buffer.byteLength(text) > HISTORY_BYTES) return Promise.reject(new Error("Schedule history limit exceeded."));
    const operation = writes.then(async () => {
      await historyDirectory(directory);
      const lock = join(directory, ".desktop-history.lock");
      // A crashed writer's lock requires explicit recovery, as for the task store.
      await writeFile(lock, String(process.pid), { flag: "wx", mode: 0o600 });
      const temporary = join(directory, `${randomUUID()}.history-tmp`);
      try {
        await writeFile(temporary, text, { flag: "wx", mode: 0o600 });
        await retryPersistentJobRename(() => rename(temporary, join(directory, "desktop-history.json")));
      } finally { await rm(temporary, { force: true }); await rm(lock, { force: true }); }
    });
    writes = operation.catch(() => {});
    return operation;
  }
  let closed = false;
  let failures = 0;
  let lastReport: string | undefined;
  const now = options.now ?? (() => new Date());
  const recordFailure = (): void => { if (!closed) failures += 1; };
  const scheduler = new CronScheduler({
    store,
    async run(task, signal) {
      const started = performance.now();
      const record: DesktopCronExecution = { id: randomUUID(), startedAt: now().toISOString(), status: "running",
        ...(options.modelLabel === undefined ? {} : { model: safeText(options.modelLabel, 128) }) };
      if (!history[task.id] && Object.keys(history).length >= 128) {
        const liveIds = new Set((await store.list()).map((saved) => saved.id));
        for (const id of Object.keys(history)) if (!liveIds.has(id)) delete history[id];
      }
      const previous = history[task.id];
      history[task.id] = [record, ...(previous ?? [])].slice(0, 10);
      // Do not start model work unless its execution record has been durably accepted.
      try { await persist(); }
      catch (error: unknown) {
        if (previous === undefined) delete history[task.id]; else history[task.id] = previous;
        throw error;
      }
      try {
        await createReadOnlyCronRunner({ workingDirectory: workspace, skillsDirectory: options.skillsDirectory,
          createModel: options.createModel, onReport: (id, report) => {
            if (!closed && !signal.aborted) { record.report = safeText(report, 1024); lastReport = `${id}: ${record.report}`; }
          } })(task, signal);
        record.status = signal.aborted ? "cancelled" : "succeeded";
      } catch (error: unknown) {
        record.status = signal.aborted ? "cancelled" : "failed";
        record.error = safeText(error instanceof Error ? error.message : "Schedule execution failed.", 512);
        throw error;
      } finally {
        record.finishedAt = now().toISOString();
        record.durationMs = Math.max(0, Math.round(performance.now() - started));
        await persist();
      }
    },
    now,
  });
  function summary(task: CronTask, rich: boolean): DesktopCronTaskSummary {
    return { id: task.id, state: task.state, kind: task.schedule.kind,
      ...(task.nextRunAt === undefined ? {} : { nextRunAt: task.nextRunAt }),
      ...(rich ? { schedule: task.schedule.kind === "cron" ? task.schedule.expression : task.schedule.at,
        ...(task.lastRunAt === undefined ? {} : { lastRunAt: task.lastRunAt }), recentRuns: structuredClone(history[task.id] ?? []) } : {}) };
  }
  const checkOpen = (): void => { if (closed) throw new Error("Desktop cron service is closed."); };
  scheduler.start(recordFailure, options.intervalMs);
  const initialTick = Promise.resolve().then(() => scheduler.tick(recordFailure)).catch(recordFailure);
  let closing: Promise<void> | undefined;
  return {
    async list(input) {
      checkOpen();
      const tasks = await scheduler.list();
      checkOpen();
      const result = tasks.slice(0, 100).map((task) => summary(task, input?.includeHistory === true));
      if (Buffer.byteLength(JSON.stringify(result)) > LIST_BYTES) throw new Error("Schedule listing exceeds its byte limit.");
      return result;
    },
    async detail(id) {
      checkOpen();
      if (!ID.test(id)) throw new Error("Invalid cron task ID.");
      const task = await store.load(id);
      checkOpen();
      return task === undefined ? undefined : summary(task, true);
    },
    async command(command) {
      checkOpen();
      const { action } = command;
      if (action === "status") return `Cron: running in this workspace. Failures: ${failures}. Last report: ${lastReport ?? "none"}`;
      if (action === "list") {
        const tasks = await scheduler.list();
        checkOpen();
        return tasks.length ? tasks.map((task) => `${task.id} [${task.state}] ${task.nextRunAt ?? "-"} ${task.schedule.kind}`).join("\n") : "No cron tasks in this workspace.";
      }
      if (action === "add" || action === "once") {
        const selected = command.skill === undefined ? undefined : command.skill.scope === "PROJECT"
          ? await readProjectSkill(workspace, command.skill.id)
          : await readSkill(options.skillsDirectory, command.skill.id);
        checkOpen();
        const schedule = action === "add" ? { kind: "cron" as const, expression: command.expression }
          : { kind: "once" as const, at: command.expression };
        const task = await scheduler.create({ workingDirectory: workspace, prompt: command.prompt, schedule,
          ...(selected === undefined ? {} : { skill: { id: selected.id, scope: selected.scope, digest: selected.digest } }) });
        return `Cron task created: ${task.id} (${task.nextRunAt})`;
      }
      if (!("id" in command) || !ID.test(command.id)) throw new Error("Invalid cron task ID.");
      const { id } = command;
      if (action === "retry") {
        const task = await store.load(id);
        checkOpen();
        if (!task) return "Cron task not found.";
        if (task.state === "finished") {
          // Preserve the scheduler's no-replay rule. Explicit retry creates a distinct paused task,
          // then manually invokes it; it cannot also fire on the next scheduler tick.
          const retry = await store.save({ version: 1, id: randomUUID(), revision: 0, state: "paused",
            workingDirectory: workspace, prompt: task.prompt, schedule: task.schedule,
            ...(task.skill === undefined ? {} : { skill: task.skill }), ...(task.skillId === undefined ? {} : { skillId: task.skillId }) });
          checkOpen();
          const ran = await scheduler.trigger(retry.id);
          return `Retry task ${retry.id}: ${ran ? "completed" : "not started"}; retained paused. Original ${id} remains finished.`;
        }
        return await scheduler.trigger(id) ? `Cron task retried: ${id}` : "Cron task is already running.";
      }
      if (action === "trigger") return await scheduler.trigger(id) ? `Cron task triggered: ${id}` : "Cron task not found, running or finished.";
      if (action === "remove") {
        if (!await scheduler.remove(id)) return "Cron task not found or running.";
        delete history[id]; await persist();
        return `Cron task removed: ${id}`;
      }
      const changed = action === "pause" ? await scheduler.pause(id) : await scheduler.resume(id);
      return changed ? `Cron task ${changed.id}: ${changed.state}` : "Cron task not found or already in the requested state.";
    },
    close() {
      if (closing) return closing;
      closed = true;
      closing = Promise.resolve().then(async () => {
        try { await scheduler.stop(); } finally { await initialTick; await writes; }
      });
      return closing;
    },
  };
}
