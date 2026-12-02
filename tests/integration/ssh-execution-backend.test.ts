import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, readdir, realpath, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import type { ChildProcess, SpawnOptions } from "node:child_process";

import { createSshExecutionBackend, type SshExecutionOptions } from "../../dist/ssh-execution-backend.js";
import type { ExecutionRequest } from "../../dist/execution-backend.js";
import { createCodingTools } from "../../dist/tools.js";

type Fake = ChildProcess & { stdout: PassThrough; stderr: PassThrough; ended: boolean; kills: string[]; finish(code: number): void };

function fakeProcess(): Fake {
  const child = new EventEmitter() as Fake;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.ended = false;
  child.kills = [];
  child.finish = (code) => {
    if (child.ended) return;
    child.ended = true;
    child.stdout.end();
    child.stderr.end();
    queueMicrotask(() => child.emit("close", code));
  };
  child.kill = ((signal?: NodeJS.Signals) => {
    child.kills.push(signal ?? "SIGTERM");
    child.finish(143);
    return true;
  }) as Fake["kill"];
  return child;
}

async function fixture(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "dragons-ssh-test-")));
  try { await run(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

function request(directory: string, overrides: Partial<ExecutionRequest> = {}): ExecutionRequest {
  return { command: "printf 'ok'", workingDirectory: directory, timeoutMilliseconds: 250,
    maxOutputBytes: 256, ...overrides };
}

function remoteDirectory(directory: string): string {
  return process.platform === "win32" ? "/mnt/shared-workspace" : directory;
}

function spawnFixture(directory: string, mode: "success" | "missing-mount" | "hang" | "disconnect" | "overflow" = "success", onReady?: () => void) {
  const calls: Array<{ args: string[]; options: SpawnOptions; child: Fake }> = [];
  let main: Fake | undefined;
  let markerWasVisible = false;
  let pidFile: string | undefined;
  const spawnSsh = (args: string[], options: SpawnOptions): ChildProcess => {
    const child = fakeProcess();
    calls.push({ args, options, child });
    const script = args.at(-1)!;
    const token = /DRAGONS_SSH_READY_([a-f0-9]{48})/.exec(script)?.[1];
    if (token) {
      main = child;
      void (async () => {
        const entries = (await readdir(directory)).filter((entry) => entry.startsWith(".dragons-ssh-"));
        assert.equal(entries.length, 1);
        markerWasVisible = (await readFile(join(directory, entries[0], "token"), "utf8")) === token;
        if (mode === "missing-mount") { child.finish(125); return; }
        assert.ok(markerWasVisible);
        pidFile = join(directory, entries[0], "pid");
        await writeFile(pidFile, "4321\n");
        assert.match(script, /pid'/);
        assert.match(script, /sh -c/);
        child.stdout.write(`DRAGONS_SSH_READY_${token}\n`);
        onReady?.();
        if (mode === "success") {
          child.stdout.write("out");
          child.stderr.write("err");
          child.finish(0);
        } else if (mode === "disconnect") {
          child.finish(255);
        } else if (mode === "overflow") {
          child.stdout.write("x".repeat(4096));
          child.finish(0);
        }
      })().catch((error: unknown) => child.emit("error", error));
    } else {
      assert.match(script, /kill -TERM/);
      void (async () => {
        assert.ok(pidFile);
        assert.equal((await readFile(pidFile, "utf8")).trim(), "4321");
        await unlink(pidFile);
        child.finish(0);
      })().catch((error: unknown) => child.emit("error", error));
    }
    return child;
  };
  return { spawnSsh, calls, get main() { return main; }, get markerWasVisible() { return markerWasVisible; } };
}

test("trusted host pins SSH authentication, disables configuration/forwarding, and cleans shared marker", async () => {
  await fixture(async (directory) => {
    const transport = spawnFixture(directory);
    const backend = await createSshExecutionBackend({ host: "build.example", user: "builder", port: 2202,
      localWorkspace: directory, remoteWorkspace: remoteDirectory(directory), spawnSsh: transport.spawnSsh });
    const result = await backend.execute(request(directory));
    assert.deepEqual(result, { ok: true, output: "outerr" });
    assert.equal(transport.markerWasVisible, true);
    assert.equal(transport.calls.length, 1);
    const [{ args, options }] = transport.calls;
    assert.deepEqual(args.slice(0, 2), ["-F", "none"]);
    assert.ok(args.includes("BatchMode=yes"));
    assert.ok(args.includes("StrictHostKeyChecking=yes"));
    assert.ok(args.includes("PreferredAuthentications=publickey"));
    assert.ok(args.includes("PasswordAuthentication=no"));
    assert.ok(args.includes("KbdInteractiveAuthentication=no"));
    assert.ok(args.includes("ClearAllForwardings=yes"));
    assert.ok(args.includes("ControlMaster=no"));
    assert.deepEqual(args.slice(-6, -1), ["-p", "2202", "-l", "builder", "build.example"]);
    assert.equal(options.stdio?.[0], "ignore");
    assert.equal(options.env?.SSH_ASKPASS, undefined);
    assert.deepEqual((await readdir(directory)).filter((entry) => entry.startsWith(".dragons-ssh-")), []);
  });
});

test("missing remote mount fails closed without running the command", async () => {
  await fixture(async (directory) => {
    const transport = spawnFixture(directory, "missing-mount");
    const backend = await createSshExecutionBackend({ host: "host", localWorkspace: directory,
      remoteWorkspace: "/other/mount", spawnSsh: transport.spawnSsh });
    const result = await backend.execute(request(directory));
    assert.equal(result.ok, false);
    assert.match(result.output, /workspace verification failed/);
    assert.equal(transport.markerWasVisible, true);
    assert.deepEqual((await readdir(directory)).filter((entry) => entry.startsWith(".dragons-ssh-")), []);
  });
});

test("host/path injection, invalid limits, wrong workspace and pre-abort never launch SSH", async () => {
  await fixture(async (directory) => {
    const transport = spawnFixture(directory);
    const base: SshExecutionOptions = { host: "host", localWorkspace: directory,
      remoteWorkspace: remoteDirectory(directory), spawnSsh: transport.spawnSsh };
    for (const invalid of [{ host: "-oProxyCommand=bad" }, { host: "host;id" },
      { user: "user;id" }, { remoteWorkspace: "relative" }, { port: 65536 },
      { localWorkspace: `${directory}/..` }]) {
      await assert.rejects(createSshExecutionBackend({ ...base, ...invalid }));
    }
    const backend = await createSshExecutionBackend(base);
    assert.equal((await backend.execute(request("/other/workspace"))).ok, false);
    assert.equal((await backend.execute(request(directory, { timeoutMilliseconds: -1 }))).ok, false);
    assert.equal((await backend.execute(request(directory, { maxOutputBytes: 100_000_000 }))).ok, false);
    const controller = new AbortController();
    controller.abort();
    assert.deepEqual(await backend.execute(request(directory, { signal: controller.signal })),
      { ok: false, output: "Command cancelled." });
    assert.equal(transport.calls.length, 0);
  });
});

test("shell tool dispatches through SSH backend; command text cannot select host or escape shell quoting", async () => {
  await fixture(async (directory) => {
    const transport = spawnFixture(directory);
    const backend = await createSshExecutionBackend({ host: "fixed-host", localWorkspace: directory,
      remoteWorkspace: remoteDirectory(directory), spawnSsh: transport.spawnSsh });
    const shell = (await createCodingTools(directory, { executionBackend: backend })).find((tool) => tool.name === "shell");
    assert.ok(shell);
    const command = "printf 'test'; echo $(id)\n'\\''";
    const result = await shell.execute({ command, host: "attacker" });
    assert.equal(result.ok, true);
    assert.equal(transport.calls.length, 1);
    assert.equal(transport.calls[0].args.at(-2), "fixed-host");
    const script = transport.calls[0].args.at(-1)!;
    assert.ok(script.startsWith("sh -c '") && script.endsWith("'"));
    const inner = script.slice("sh -c '".length, -1).replaceAll("'\"'\"'", "'");
    const quotedCommand = `'${command.replaceAll("'", "'\"'\"'")}'`;
    assert.ok(inner.includes(`sh -c ${quotedCommand} </dev/null & child=$!`));
  });
});

test("abort and deadline send a second authenticated SSH stop before killing local transport", async () => {
  for (const reason of ["abort", "deadline"] as const) {
    await fixture(async (directory) => {
      const controller = new AbortController();
      const transport = spawnFixture(directory, "hang", reason === "abort" ? () => controller.abort() : undefined);
      const backend = await createSshExecutionBackend({ host: "host", localWorkspace: directory,
        remoteWorkspace: remoteDirectory(directory), spawnSsh: transport.spawnSsh });
      let timedOut = 0;
      const result = await backend.execute(request(directory, { signal: controller.signal,
        timeoutMilliseconds: reason === "deadline" ? 100 : 500, onTimeout: () => { timedOut += 1; } }));
      assert.equal(transport.markerWasVisible, true);
      assert.equal(result.ok, false);
      assert.match(result.output, reason === "abort" ? /cancelled/ : /timed out/);
      assert.equal(timedOut, reason === "deadline" ? 1 : 0);
      assert.equal(transport.calls.length, 2);
      assert.ok(transport.main?.kills.includes("SIGTERM"));
      assert.deepEqual((await readdir(directory)).filter((entry) => entry.startsWith(".dragons-ssh-")), []);
    });
  }
});

test("failed stop reports uncertain remote state, not a successful cancellation", async () => {
  await fixture(async (directory) => {
    const controller = new AbortController();
    const transport = spawnFixture(directory, "hang", () => controller.abort());
    const spawnSsh: SshExecutionOptions["spawnSsh"] = (args, options) => {
      if (!args.at(-1)?.includes("DRAGONS_SSH_READY_")) {
        const child = fakeProcess();
        queueMicrotask(() => child.finish(125));
        return child;
      }
      return transport.spawnSsh(args, options);
    };
    const backend = await createSshExecutionBackend({ host: "host", localWorkspace: directory,
      remoteWorkspace: remoteDirectory(directory), spawnSsh });
    const result = await backend.execute(request(directory, { signal: controller.signal }));
    assert.equal(controller.signal.aborted, true);
    assert.equal(result.ok, false);
    assert.match(result.output, /could not be confirmed/);
  });
});

test("unexpected SSH disconnect attempts remote stop, and output remains byte-bounded", async () => {
  for (const mode of ["disconnect", "overflow"] as const) {
    await fixture(async (directory) => {
      const transport = spawnFixture(directory, mode);
      const backend = await createSshExecutionBackend({ host: "host", localWorkspace: directory,
        remoteWorkspace: remoteDirectory(directory), spawnSsh: transport.spawnSsh });
      const result = await backend.execute(request(directory, { maxOutputBytes: 64 }));
      if (mode === "disconnect") {
        assert.deepEqual(result, { ok: false, output: "SSH disconnected; remote command stopped." });
        assert.equal(transport.calls.length, 2);
      } else {
        assert.equal(result.ok, true);
        assert.ok(Buffer.byteLength(result.output) <= 64);
        assert.match(result.output, /truncated/);
        assert.equal(transport.calls.length, 1);
      }
    });
  }
});
