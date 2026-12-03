import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { selectLaunchMode, launchDesktopProcess } from "../../dist/cli/desktop-launch.js";

// No actual Electron, personal HOME, credentials or provider processes are used here.
test("only bare macOS TTY entry defaults to Desktop; explicit terminal preserves remaining arguments", () => {
  const tty = { platform: "darwin", inputIsTTY: true, outputIsTTY: true };
  assert.deepEqual(selectLaunchMode([], tty), { mode: "desktop", args: [] });
  for (const options of [{ ...tty, inputIsTTY: false }, { ...tty, outputIsTTY: false }, { ...tty, platform: "linux" }, { ...tty, platform: "win32" }]) {
    assert.deepEqual(selectLaunchMode([], options), { mode: "terminal", args: [] });
  }
  for (const args of [["--help"], ["--version"], ["tui"], ["run", "hello"], ["--profile", "fixture"], ["--unknown"]]) {
    assert.deepEqual(selectLaunchMode(args, tty), { mode: "terminal", args });
  }
  assert.deepEqual(selectLaunchMode(["--terminal", "run", "--desktop"], tty), { mode: "terminal", args: ["run", "--desktop"] });
  assert.deepEqual(selectLaunchMode(["--desktop"], { ...tty, inputIsTTY: false }), { mode: "desktop", args: [] });
  assert.throws(() => selectLaunchMode(["--desktop", "--profile", "fixture"], tty), /does not accept CLI arguments/);
});

test("actual executable entry dispatches Desktop only for a bare macOS TTY", async () => {
  const source = await readFile(new URL("../../src/cli.ts", import.meta.url), "utf8");
  const entry = source.slice(source.lastIndexOf("if (process.argv[1]"))
    .replaceAll("import.meta.url", JSON.stringify("file:///fixture/cli.js"))
    .replace("error: unknown", "error");
  for (const row of [
    { args: [], inputTTY: true, outputTTY: true, desktop: true },
    { args: [], inputTTY: false, outputTTY: true, desktop: false },
    { args: [], inputTTY: true, outputTTY: false, desktop: false },
    { args: ["--help"], inputTTY: true, outputTTY: true, desktop: false },
    { args: ["--terminal", "--help"], inputTTY: true, outputTTY: true, desktop: false },
  ]) {
    let launches = 0;
    const terminal: unknown[] = [];
    const context = vm.createContext({
      process: { argv: ["node", "/fixture/symlink", ...row.args], platform: "darwin",
        stdin: { isTTY: row.inputTTY }, stdout: { isTTY: row.outputTTY }, stderr: { write: () => assert.fail("unexpected error") } },
      fileURLToPath: () => "/fixture/cli.js", realpathSync: () => "/fixture/cli.js",
      selectLaunchMode, launchDefaultDesktop: async () => { launches++; return 0; },
      main: async (args: string[]) => { terminal.push(args); }, AgentRunCancelledError: class extends Error {},
    });
    vm.runInContext(entry, context);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(launches, row.desktop ? 1 : 0);
    assert.equal(terminal.length, row.desktop ? 0 : 1);
    if (!row.desktop) assert.deepEqual(terminal[0], row.args[0] === "--terminal" ? row.args.slice(1) : row.args);
  }
});

test("real subprocess FD3 carries readiness without using a personal HOME or provider", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "dragons-launch-home-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const output: string[] = [];
  const code = await launchDesktopProcess(process.execPath, ["--input-type=module", "-e",
    "import { writeSync } from 'node:fs'; writeSync(3, 'DRAGONS_DESKTOP_READY\\n'); setTimeout(() => process.exit(0), 30);"], {
    environment: { HOME: home, USERPROFILE: home, TMPDIR: home }, write: (message) => output.push(message), timeoutMs: 5000,
  });
  assert.equal(code, 0);
  assert.deepEqual(output, ["Dragons Desktop window ready.\n"]);
});

function fixture(options: { timeoutMs?: number; killGraceMs?: number } = {}) {
  const status = new PassThrough();
  const signals = new EventEmitter();
  const output: string[] = [];
  const kills: string[] = [];
  const child = Object.assign(new EventEmitter(), {
    stdio: [null, null, null, status], kill(signal: string) { kills.push(signal); return true; },
  });
  let spawnOptions: any;
  const completion = launchDesktopProcess("fixture-electron", ["fixture-main"], {
    ...options, spawn: ((_file: string, _args: string[], opts: unknown) => { spawnOptions = opts; return child; }) as any,
    signals: signals as any, write: (message) => output.push(message),
    environment: { ELECTRON_RUN_AS_NODE: "1", FIXTURE: "kept" },
  });
  return { status, signals, output, kills, child, completion, spawnOptions };
}

test("process creation is not readiness: only a loaded/shown window status announces ready", async () => {
  const f = fixture();
  assert.deepEqual(f.output, []);
  assert.equal(f.spawnOptions.env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(f.spawnOptions.env.FIXTURE, "kept");
  assert.equal(f.spawnOptions.env.DRAGONS_DESKTOP_LAUNCH_STATUS, "1");
  f.child.emit("spawn");
  assert.deepEqual(f.output, []);
  f.status.write("DRAGONS_DESKTOP_"); f.status.write("READY\n");
  assert.deepEqual(f.output, ["Dragons Desktop window ready.\n"]);
  f.status.write("DRAGONS_DESKTOP_READY\n");
  assert.equal(f.output.length, 1);
  f.child.emit("exit", 0, null);
  assert.equal(await f.completion, 0);
  assert.equal(f.signals.listenerCount("SIGTERM"), 0);
});

test("clean early exit is still a failed Desktop launch", async () => {
  const f = fixture(); f.child.emit("exit", 0, null);
  assert.equal(await f.completion, 1);
  assert.match(f.output.join(""), /before its window was ready/);
});

test("spawn failures never disclose raw error details", async () => {
  const f = fixture(); f.child.emit("error", new Error("private-executable-path"));
  assert.equal(await f.completion, 1);
  assert.match(f.output.join(""), /could not start/);
  assert.doesNotMatch(f.output.join(""), /private-executable-path/);
});

test("readiness timeout terminates then kills an unresponsive child within a bound", async () => {
  const f = fixture({ timeoutMs: 10, killGraceMs: 10 });
  assert.equal(await f.completion, 1);
  assert.deepEqual(f.kills, ["SIGTERM", "SIGKILL"]);
  assert.match(f.output.join(""), /timed out/);
  assert.equal(f.signals.listenerCount("SIGINT"), 0);
});

test("status capacity is bounded and a failure cannot become ready later", async () => {
  const f = fixture({ killGraceMs: 10 });
  f.status.write("x".repeat(1025));
  f.status.write("DRAGONS_DESKTOP_READY\n");
  assert.equal(await f.completion, 1);
  assert.doesNotMatch(f.output.join(""), /window ready/);
});

test("signals use the actual registered signal and do not announce startup failure on cancellation", async () => {
  const f = fixture({ killGraceMs: 10 }); f.signals.emit("SIGINT");
  assert.deepEqual(f.kills, ["SIGINT"]);
  f.child.emit("exit", null, "SIGINT");
  assert.equal(await f.completion, 130);
  assert.deepEqual(f.output, []);
});
