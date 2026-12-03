import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDockerExecutionBackend } from "../../dist/docker-execution-backend.js";
import type { ExecutionRequest } from "../../dist/execution-backend.js";

const fakeDocker = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const root = path.dirname(process.argv[1]);
const args = process.argv.slice(2);
fs.appendFileSync(path.join(root, 'invocations'), JSON.stringify({args, env: process.env}) + '\\n');
if (args.includes('rm')) {
  process.exit(fs.existsSync(path.join(root, 'cleanup-fail')) ? 1 : 0);
}
const command = args.at(-1);
if (command === 'hang') {
  fs.writeFileSync(path.join(root, 'started'), 'yes');
  setInterval(() => {}, 1000);
} else if (command === 'large') {
  process.stdout.write('aaaaaa');
  process.stderr.write('bbbbbb');
} else if (command === 'fail') {
  process.stderr.write('failure');
  process.exitCode = 7;
} else {
  process.stdout.write('executed');
}
`;

type Invocation = { args: string[]; env: Record<string, string> };

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "dragons-docker-")));
  t.after(async () => { await rm(directory, { recursive: true, force: true }); });
  const executable = join(directory, "docker-fake");
  await writeFile(executable, fakeDocker);
  await chmod(executable, 0o755);
  const backend = createDockerExecutionBackend({
    image: "local/test@sha256:0123456789abcdef", workspaceDirectory: directory,
    dockerExecutable: executable, memoryBytes: 134_217_728, cpus: 0.5, pidsLimit: 16,
  });
  const request = (command: string, extra: Partial<ExecutionRequest> = {}): ExecutionRequest => ({
    command, workingDirectory: directory, timeoutMilliseconds: 2_000, maxOutputBytes: 32, ...extra,
  });
  const invocations = async (): Promise<Invocation[]> => {
    try { return (await readFile(join(directory, "invocations"), "utf8")).trim().split("\n").map((line) => JSON.parse(line) as Invocation); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  };
  return { directory, backend, request, invocations };
}

async function waitForStart(directory: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try { if (await readFile(join(directory, "started"), "utf8") === "yes") return; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Fake Docker did not start.");
}

function flag(args: string[], name: string): string | undefined { return args[args.indexOf(name) + 1]; }

test("Docker backend binds only its workspace and constrains container privileges, resources and daemon", async (t) => {
  const { directory, backend, request, invocations } = await fixture(t);
  await mkdir(join(directory, "sub"));
  const result = await backend.execute(request("printf 'literal; $(id)'", { workingDirectory: join(directory, "sub") }));
  assert.deepEqual(result, { ok: true, output: "executed" });
  const [run, cleanup] = await invocations();
  assert.ok(run && cleanup);
  assert.equal(run.args[0], "--host");
  assert.equal(run.args[1], "unix:///var/run/docker.sock");
  assert.equal(flag(run.args, "--mount"), `type=bind,source=${directory},target=/workspace`);
  assert.equal(flag(run.args, "--workdir"), "/workspace/sub");
  assert.equal(flag(run.args, "--network"), "none");
  assert.equal(flag(run.args, "--pull"), "never");
  assert.equal(flag(run.args, "--cap-drop"), "ALL");
  assert.equal(flag(run.args, "--security-opt"), "no-new-privileges=true");
  assert.equal(flag(run.args, "--pids-limit"), "16");
  assert.equal(flag(run.args, "--memory"), "134217728");
  assert.equal(flag(run.args, "--cpus"), "0.5");
  assert.equal(flag(run.args, "--entrypoint"), "/bin/sh");
  assert.ok(run.args.includes("--read-only"));
  assert.ok(run.args.includes("--tmpfs"));
  assert.equal(run.args.at(-1), "printf 'literal; $(id)'");
  assert.equal(run.args.at(-2), "-c");
  // macOS may inject this CoreFoundation variable into a launched process even
  // when spawn receives only PATH and HOME explicitly.
  assert.deepEqual(Object.keys(run.env).filter((key) => !(process.platform === "darwin" && key === "__CF_USER_TEXT_ENCODING")).sort(), ["HOME", "PATH"]);
  assert.equal(run.env.HOME, "/");
  assert.equal(cleanup.args.at(-1), flag(run.args, "--name"));
  assert.deepEqual(cleanup.args.slice(0, 5), ["--host", "unix:///var/run/docker.sock", "rm", "--force", "--volumes"]);
});

test("rejects path escapes, symlinks, invalid limits and pre-aborted calls before Docker starts", async (t) => {
  const { directory, backend, request, invocations } = await fixture(t);
  const outside = await realpath(await mkdtemp(join(tmpdir(), "dragons-docker-outside-")));
  t.after(async () => { await rm(outside, { recursive: true, force: true }); });
  await symlink(outside, join(directory, "escape"));
  for (const workingDirectory of [outside, join(directory, ".."), join(directory, "escape")]) {
    assert.equal((await backend.execute(request("safe", { workingDirectory }))).ok, false);
  }
  assert.equal((await backend.execute(request("safe", { timeoutMilliseconds: 0 }))).ok, false);
  assert.equal((await backend.execute(request("safe", { maxOutputBytes: 0 }))).ok, false);
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(await backend.execute(request("safe", { signal: controller.signal })), { ok: false, output: "Command cancelled." });
  assert.deepEqual(await invocations(), []);
  assert.throws(() => createDockerExecutionBackend({ image: "--privileged", workspaceDirectory: directory }));
  assert.throws(() => createDockerExecutionBackend({ image: "local/test", workspaceDirectory: directory, dockerSocket: "tcp://remote" }));
  assert.throws(() => createDockerExecutionBackend({ image: "local/test", workspaceDirectory: `${directory},extra` }));
});

test("unavailable Docker executable fails closed without starting a shell", async (t) => {
  const { directory, request } = await fixture(t);
  const backend = createDockerExecutionBackend({
    image: "local/test", workspaceDirectory: directory, dockerExecutable: join(directory, "missing-docker"),
  });
  assert.deepEqual(await backend.execute(request("safe")), { ok: false, output: "Docker command could not be started." });
});

test("caps aggregate stdout/stderr and preserves nonzero command failure", async (t) => {
  const { backend, request } = await fixture(t);
  const capped = await backend.execute(request("large", { maxOutputBytes: 8 }));
  assert.equal(capped.ok, true);
  assert.match(capped.output, /\[output truncated at 8 bytes\]$/);
  assert.equal(Buffer.byteLength(capped.output.split("[output truncated")[0]!.trimEnd()), 8);
  assert.deepEqual(await backend.execute(request("fail")), { ok: false, output: "failure" });
});

test("abort kills the run and removes its named container", async (t) => {
  const { directory, backend, request, invocations } = await fixture(t);
  const controller = new AbortController();
  const pending = backend.execute(request("hang", { signal: controller.signal }));
  await waitForStart(directory);
  controller.abort();
  assert.deepEqual(await pending, { ok: false, output: "Command cancelled." });
  const [run, cleanup] = await invocations();
  assert.equal(cleanup?.args.at(-1), flag(run!.args, "--name"));
});

test("timeout fires hook only after cleanup and exposes cleanup failures", async (t) => {
  const { directory, backend, request, invocations } = await fixture(t);
  let cleanupObserved = false;
  const pending = backend.execute(request("hang", { timeoutMilliseconds: 1_000, onTimeout: () => { cleanupObserved = true; } }));
  await waitForStart(directory);
  const result = await pending;
  assert.equal(result.ok, false);
  assert.match(result.output, /^Command timed out after 1000ms\./);
  assert.equal(cleanupObserved, true);
  assert.equal((await invocations()).length, 2);
  await writeFile(join(directory, "cleanup-fail"), "yes");
  const failed = await backend.execute(request("hang", { timeoutMilliseconds: 150 }));
  assert.match(failed.output, /cleanup could not be confirmed/);
});
