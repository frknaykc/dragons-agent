import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createSingularityExecutionBackend, type SingularityExecutionOptions } from "../../dist/singularity-execution-backend.js";
import type { ExecutionRequest } from "../../dist/execution-backend.js";

// Exercise the actual adapter, while replacing only the external container binary.
class FakeProcess extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly kills: string[] = [];
  kill(signal: string): boolean {
    this.kills.push(signal);
    queueMicrotask(() => this.emit("close", null));
    return true;
  }
  close(code: number): void { this.emit("close", code); }
}

async function fixture(run: (options: SingularityExecutionOptions, fake: FakeProcess, record: {
  args: string[]; settings: Parameters<NonNullable<SingularityExecutionOptions["spawnProcess"]>>[2];
  spawned: Promise<void>;
}) => Promise<void>): Promise<void> {
  const root = await realpath(await mkdtemp(join(process.env.TMPDIR ?? "/tmp", "dragons-singularity-")));
  try {
    const workspace = join(root, "workspace");
    await mkdir(workspace);
    const executable = join(root, "apptainer");
    const image = join(root, "verified.sif");
    await writeFile(executable, "fake runtime");
    await writeFile(image, "fake SIF");
    const fake = new FakeProcess();
    let markSpawned!: () => void;
    const spawned = new Promise<void>((resolve) => { markSpawned = resolve; });
    const record = { args: [] as string[], settings: {} as Parameters<NonNullable<SingularityExecutionOptions["spawnProcess"]>>[2], spawned };
    const options: SingularityExecutionOptions = {
      executable, image, workspace,
      spawnProcess: (_binary, args, settings) => {
        assert.equal(_binary, executable);
        record.args = args;
        record.settings = settings;
        markSpawned();
        return fake as unknown as ChildProcessWithoutNullStreams;
      },
    };
    await run(options, fake, record);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function request(workspace: string, overrides: Partial<ExecutionRequest> = {}): ExecutionRequest {
  return { command: "printf '%s' hello", workingDirectory: workspace, timeoutMilliseconds: 500,
    maxOutputBytes: 128, ...overrides };
}

test("pins local image, workspace and binary; passes command as one container-shell argument with no host shell or credentials", async () => {
  await fixture(async (options, fake, record) => {
    options.memoryBytes = 512 * 1024 * 1024;
    options.cpus = 1.5;
    const backend = await createSingularityExecutionBackend(options);
    const promise = backend.execute(request(options.workspace, { command: "printf 'x'; $(whoami)" }));
    await record.spawned;
    fake.stdout.write("ok");
    fake.close(0);
    assert.deepEqual(await promise, { ok: true, output: "ok" });
    assert.deepEqual(record.args, [
      "exec", "--containall", "--cleanenv", "--no-home", "--no-mount", "home,cwd,tmp,hostfs,bind-paths",
      "--net", "--network", "none", "--bind", `${options.workspace}:/workspace:rw`, "--pwd", "/workspace",
      "--memory", "536870912", "--cpus", "1.5", options.image, "/bin/sh", "-c", "printf 'x'; $(whoami)",
    ]);
    assert.equal(record.settings?.shell, false);
    const uid = process.platform === "linux" ? process.getuid!() : 0;
    assert.deepEqual(record.settings?.env, { PATH: "/usr/bin:/bin", HOME: "/", LANG: "C", LC_ALL: "C",
      ...(uid ? { XDG_RUNTIME_DIR: `/run/user/${uid}`, DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${uid}/bus` } : {}) });
    assert.equal(record.settings?.cwd, options.workspace);
    assert.deepEqual(record.settings?.stdio, ["ignore", "pipe", "pipe"]);
  });
});

test("rejects nonlocal images, invalid resource limits and mismatched or changed workspace without spawning", async () => {
  await fixture(async (options, _fake, record) => {
    await assert.rejects(createSingularityExecutionBackend({ ...options, image: "docker://ubuntu" }), /local .sif/);
    await assert.rejects(createSingularityExecutionBackend({ ...options, image: "library://image.sif" }), /local .sif/);
    await assert.rejects(createSingularityExecutionBackend({ ...options, memoryBytes: -1 }), /memoryBytes/);
    await assert.rejects(createSingularityExecutionBackend({ ...options, cpus: NaN }), /cpus/);
    const backend = await createSingularityExecutionBackend(options);
    assert.deepEqual(await backend.execute(request("/another/workspace")),
      { ok: false, output: "Execution workspace or runtime changed." });
    assert.deepEqual(await backend.execute(request(options.workspace, { maxOutputBytes: 0 })),
      { ok: false, output: "Invalid execution request." });
    assert.deepEqual(await backend.execute(request(options.workspace, { timeoutMilliseconds: 600_001 })),
      { ok: false, output: "Invalid execution request." });
    assert.deepEqual(await backend.execute(request(options.workspace, { maxOutputBytes: 1_048_577 })),
      { ok: false, output: "Invalid execution request." });
    assert.deepEqual(record.args, []);
    await rm(options.image);
    await writeFile(options.image, "replacement");
    assert.deepEqual(await backend.execute(request(options.workspace)),
      { ok: false, output: "Execution workspace or runtime changed." });
    assert.deepEqual(record.args, []);
  });
});

test("rejects symlinked workspace and missing runtime during setup", async () => {
  await fixture(async (options) => {
    const alias = join(options.workspace, "..", "alias");
    await symlink(options.workspace, alias);
    await assert.rejects(createSingularityExecutionBackend({ ...options, workspace: alias }), /canonical/);
    await assert.rejects(createSingularityExecutionBackend({ ...options, executable: join(options.workspace, "absent") }));
    const embeddedImage = join(options.workspace, "image.sif");
    await writeFile(embeddedImage, "mutable");
    await assert.rejects(createSingularityExecutionBackend({ ...options, image: embeddedImage }), /outside the writable workspace/);
    const malformedBind = join(options.workspace, "comma,bind");
    await mkdir(malformedBind);
    await assert.rejects(createSingularityExecutionBackend({ ...options, workspace: malformedBind }), /canonical/);
  });
});

test("aggregate stdout/stderr is byte-bounded on success and nonzero exit", async () => {
  await fixture(async (options, fake, record) => {
    const backend = await createSingularityExecutionBackend(options);
    const running = backend.execute(request(options.workspace, { maxOutputBytes: 4 }));
    await record.spawned;
    assert.equal(record.settings?.env?.DBUS_SESSION_BUS_ADDRESS, undefined);
    assert.equal(record.settings?.env?.XDG_RUNTIME_DIR, undefined);
    fake.stdout.write("abc");
    fake.stderr.write("def");
    fake.close(1);
    assert.deepEqual(await running, { ok: false, output: "abcd\n[output truncated at 4 bytes]" });
  });
});

test("pre-abort does not spawn; in-flight abort stops child and removes listener", async () => {
  await fixture(async (options, fake, record) => {
    const backend = await createSingularityExecutionBackend(options);
    const controller = new AbortController();
    controller.abort();
    assert.deepEqual(await backend.execute(request(options.workspace, { signal: controller.signal })),
      { ok: false, output: "Command cancelled." });
    assert.deepEqual(record.args, []);
    const live = new AbortController();
    const running = backend.execute(request(options.workspace, { signal: live.signal }));
    await record.spawned;
    live.abort();
    assert.deepEqual(await running, { ok: false, output: "Command cancelled." });
    assert.deepEqual(fake.kills, ["SIGTERM"]);
    live.abort();
    assert.deepEqual(fake.kills, ["SIGTERM"]);
  });
});

test("deadline kills child and calls onTimeout exactly once; spawn failure does not hang", async () => {
  await fixture(async (options, fake) => {
    const backend = await createSingularityExecutionBackend(options);
    let callbacks = 0;
    const result = await backend.execute(request(options.workspace, {
      timeoutMilliseconds: 10, onTimeout: () => { callbacks += 1; },
    }));
    assert.deepEqual(result, { ok: false, output: "Command timed out after 10ms." });
    assert.deepEqual(fake.kills, ["SIGTERM"]);
    assert.equal(callbacks, 1);
    const broken = await createSingularityExecutionBackend({ ...options, spawnProcess: () => { throw new Error("private path"); } });
    assert.deepEqual(await broken.execute(request(options.workspace)),
      { ok: false, output: "Container runtime could not start." });
  });
});
