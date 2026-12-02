// Opt-in, inside a disposable Linux guest only, as an ordinary user:
// node scripts/verify-execution-hpc-live.mjs /absolute/trusted.sif /usr/bin/apptainer
// Needs only dist/singularity-execution-backend.js and its ESM package scope (or Node 22.7+).
// No image pulls, privilege changes, production substitutions or runtime configuration changes.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createSingularityExecutionBackend } from '../dist/singularity-execution-backend.js';

assert.ok(process.platform === 'linux' && process.getuid() !== 0, 'Use a disposable Linux guest as a non-root user.');
const [, , image, executable] = process.argv;
assert.ok(image && executable, 'Supply a trusted local SIF and runtime executable.');
const root = await realpath(await mkdtemp('/tmp/dragons-hpc-'));
const workspace = join(root, 'work');
const memoryBytes = 128 * 1024 * 1024;
const cpus = 0.5;
const hostPidNS = await readlink('/proc/self/ns/pid');
const hostNetNS = await readlink('/proc/self/ns/net');
function request(command, extra = {}) {
  return { command, workingDirectory: workspace, timeoutMilliseconds: 10000, maxOutputBytes: 4096, ...extra };
}
// Emit only fixture assertions and known error categories, never raw guest output.
function runtimeFailure(output) {
  const categories = [
    [/^FIXTURE_SESSION_EXPOSED$/m, 'guest user bus address, runtime directory or socket exposed to payload'],
    [/DBUS_SESSION_BUS_ADDRESS is not set/i, 'DBUS_SESSION_BUS_ADDRESS is not set'],
    [/XDG_RUNTIME_DIR is not set/i, 'XDG_RUNTIME_DIR is not set'],
    [/DBUS_SESSION_BUS_ADDRESS|XDG_RUNTIME_DIR/i, 'user systemd/DBus environment unavailable'],
    [/no permission.*network|network.*not allowed/i, 'network namespace not permitted'],
    [/cgroup/i, 'runtime rejected cgroup setup'],
    [/squashfs|squashfuse/i, 'runtime could not mount squashfs'],
    [/user namespace|userns/i, 'user namespace unavailable'],
    [/permission denied|operation not permitted/i, 'runtime permission denied'],
    [/unknown flag|unknown option/i, 'unsupported isolation option'],
  ];
  return categories.find(([pattern]) => pattern.test(output))?.[1] ?? 'runtime or fixture command failed';
}
async function members(ns) {
  const found = [];
  for (const pid of (await readdir('/proc')).filter((s) => /^\d+$/.test(s))) {
    try { if (await readlink(`/proc/${pid}/ns/pid`) === ns) found.push(pid); }
    catch (e) { if (!['ENOENT', 'EACCES', 'EPERM'].includes(e.code)) throw e; }
  }
  return found;
}
async function lifecycle(backend, mode) {
  const ready = join(workspace, mode);
  const controller = new AbortController();
  const timeoutMilliseconds = mode === 'timeout' ? 6000 : 20000;
  let notified = 0;
  let done;
  // Rootless systemd delegation needs a real user bus on the guest. The *runtime*
  // may use it; the capped *payload* must see neither its address nor its socket.
  const userDir = `/run/user/${process.getuid()}`;
  let sessionCheck = '';
  if (mode === 'cgroup') {
    assert.ok((await stat(join(userDir, 'bus'))).isSocket(), 'guest fixture needs a live user bus socket');
    sessionCheck = `test -z "\${DBUS_SESSION_BUS_ADDRESS+x}\${XDG_RUNTIME_DIR+x}" && test ! -e '${userDir}/bus' || { echo FIXTURE_SESSION_EXPOSED; exit 1; }; `;
  }
  const pending = backend.execute(request(`${sessionCheck}readlink /proc/self/ns/pid > ${mode}.tmp && mv ${mode}.tmp ${mode} && exec sleep 45`, {
    timeoutMilliseconds, signal: controller.signal, onTimeout: () => { notified++; },
  })).then((value) => (done = value));
  try {
    let ns;
    for (let i = 0; i < 100 && !ns; i++) {
      if (done) {
        if (mode === 'cgroup' && !done.ok && /while applying cgroups config/i.test(done.output)) {
          const files = await readdir(workspace);
          assert.ok(!files.includes(mode) && !files.includes(`${mode}.tmp`), 'payload started despite cgroup rejection');
          console.log('OBSERVED capped execution rejected before payload marker');
        }
        throw new Error(runtimeFailure(done.output));
      }
      try { ns = (await readFile(ready, 'utf8')).trim(); }
      catch (e) { if (e.code !== 'ENOENT') throw e; await delay(40); }
    }
    assert.match(ns ?? '', /^pid:\[\d+\]$/, 'payload did not start');
    assert.notEqual(ns, hostPidNS, 'payload shares guest PID namespace');
    const [pid] = await members(ns);
    assert.ok(pid, 'cannot observe running payload');
    if (mode === 'cgroup') {
      const path = (await readFile(`/proc/${pid}/cgroup`, 'utf8')).trim().match(/^0::(\/[^\n]*)$/)?.[1];
      assert.ok(path && !path.split('/').includes('..'), 'no observable unified cgroup');
      const dir = join('/sys/fs/cgroup', path);
      assert.equal((await readFile(join(dir, 'memory.max'), 'utf8')).trim(), String(memoryBytes), 'memory.max mismatch');
      const [quota, period] = (await readFile(join(dir, 'cpu.max'), 'utf8')).trim().split(/\s+/).map(Number);
      assert.ok(period > 0 && quota / period === cpus, 'cpu.max mismatch');
      console.log(`OBSERVED memory.max=${memoryBytes} cpu.max=${quota} ${period}`);
    }
    if (mode !== 'timeout') controller.abort();
    const result = await pending;
    assert.equal(result.ok, false);
    assert.ok(mode === 'timeout' ? result.output.startsWith(`Command timed out after ${timeoutMilliseconds}ms.`)
      : result.output === 'Command cancelled.', 'wrong termination reason');
    assert.equal(notified, mode === 'timeout' ? 1 : 0);
    for (let i = 0; i < 40 && (await members(ns)).length; i++) await delay(50);
    assert.equal((await members(ns)).length, 0, 'payload processes still alive');
  } finally { controller.abort(); await pending; }
}
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); }
  catch (e) {
    // Suppress assertion actual/expected fields, paths and error stacks.
    const message = String(e.message).split('\n')[0];
    console.error(`FAIL ${name}: ${e.code && e.code !== 'ERR_ASSERTION' ? e.code : message}`);
    process.exitCode = 1;
  }
}
try {
  await mkdir(workspace);
  await writeFile(join(root, 'private-marker'), 'private fixture');
  process.env.DRAGONS_HPC_CANARY = 'fixture';
  process.env.APPTAINERENV_DRAGONS_HPC_INJECT = 'fixture';
  const config = { workspace, image, executable };
  const plain = await createSingularityExecutionBackend(config);
  const limited = await createSingularityExecutionBackend({ ...config, memoryBytes, cpus });
  await check('other workspace denied', async () => {
    const result = await plain.execute(request('touch escaped', { workingDirectory: root }));
    assert.ok(!result.ok && result.output === 'Execution workspace or runtime changed.', 'other workspace was not denied');
    assert.ok(!(await readdir(root)).includes('escaped'), 'rejected command ran');
  });
  await check('workspace bind, env and network isolation', async () => {
    const result = await plain.execute(request(`set -eu
      fail() { echo "FIXTURE_FAIL:$1"; exit 1; }
      test "$PWD" = /workspace || fail cwd
      test ! -e '${root}/private-marker' || fail sibling-visible
      test -z "\${DRAGONS_HPC_CANARY+x}\${DRAGONS_HPC_INJECT+x}" || fail env
      test "$(readlink /proc/self/ns/net)" != '${hostNetNS}' || fail network-namespace
      # /proc/net/dev reflects the calling process's actual network namespace.
      test "$(awk -F: 'NR>2 {gsub(/ /,\"\",$1); print $1}' /proc/net/dev)" = lo || fail interfaces
      printf 'isolated' > proof`));
    if (!result.ok) {
      const marker = result.output.match(/^FIXTURE_FAIL:(cwd|sibling-visible|env|network-namespace|interfaces)$/m);
      throw new Error(marker ? `fixture failed at ${marker[1]}` : runtimeFailure(result.output));
    }
    assert.equal(await readFile(join(workspace, 'proof'), 'utf8'), 'isolated', 'workspace proof missing');
  });
  // Separate policy profiles: an uncapped result never counts as a capped result.
  await check('kernel cgroup limits, user bus isolation and cleanup', () => lifecycle(limited, 'cgroup'));
  await check('in-flight cancellation and cleanup', () => lifecycle(plain, 'abort'));
  await check('in-flight timeout and cleanup', () => lifecycle(plain, 'timeout'));
} finally {
  await rm(root, { recursive: true, force: true });
}
if (!process.exitCode) console.log('EXECUTION_HPC_LIVE_PASS');
