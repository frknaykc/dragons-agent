import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { machine, release, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { escapePattern, nativeEnforcementTests, nativeRegressionFiles, validateNativeManifest } from './native-enforcement-suite.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
// Same signed launchd parent slot asserted by chrome-launch-authority/native-tab-stage.
export const launchdParentSlot = '3cdf43290db1fafad1c525f135bef73f54033bf03927cd7336419ac268b28e33';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function assertPreconditions(evidence) {
  assert.equal(evidence.platform, 'darwin', 'Native acceptance requires macOS');
  assert.equal(evidence.arch, 'arm64', 'Native acceptance requires ARM64 Node');
  assert.equal(evidence.machine, 'arm64', 'Native acceptance requires ARM64 hardware');
  assert.equal(evidence.node, 'v22.22.2', 'Use the validated Node 22.22.2');
  assert.equal(evidence.virtualMachine, '0', 'Native acceptance requires a physical Mac');
  assert.match(evidence.sip, /^System Integrity Protection status: enabled\.$/, 'SIP must be enabled');
  assert.equal(evidence.enforced, '1', 'AMFI launch constraints must be enforced');
  assert.equal(evidence.thirdPartyAllowed, '1', 'Third-party launch constraints must be enabled');
  assert.ok(evidence.uid > 0, 'Run manually as the logged-in user, not root');
}

export function assertDenied(result) {
  assert.ok(result.signal === 'SIGKILL' || ['EPERM', 'EACCES'].includes(result.error), 'Direct launch was not denied by the OS');
  assert.equal(result.stdout ?? '', '', 'Denied fixture entered main');
}

export function assertSignature(display) {
  const slots = display.match(/^\s*-9=[^\r\n]+$/gm) ?? [];
  assert.equal(slots.length, 1, 'Expected exactly one embedded parent constraint');
  assert.equal(slots[0].trim(), `-9=${launchdParentSlot}`, 'Wrong signed parent constraint');
}

export function assertRegressions(tap) {
  const result = {};
  for (const key of ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) {
    const matches = [...tap.matchAll(new RegExp(`^# ${key} (\\d+)$`, 'gm'))];
    assert.equal(matches.length, 1, `Missing/ambiguous TAP total: ${key}`);
    result[key] = Number(matches[0][1]);
  }
  assert.deepEqual(result, { tests: 36, pass: 36, fail: 0, cancelled: 0, skipped: 0, todo: 0 });
  for (const name of Object.values(nativeEnforcementTests).flat()) {
    assert.match(tap, new RegExp(`^ok \\d+ - ${escapePattern(name)}$`, 'm'), `Missing native regression: ${name}`);
  }
  return result;
}

export function acceptanceStatus(dirty, candidate) {
  assert.ok(!dirty || candidate, 'Clean worktree required for commit-bound native acceptance; --candidate is non-acceptance verification only');
  return candidate ? 'CANDIDATE_VERIFIED' : 'PASS';
}

function command(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root, encoding: 'utf8', timeout: 15_000, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, LC_ALL: 'C', PATH: `${dirname(process.execPath)}${sep === '/' ? ':' : ';'}${process.env.PATH ?? ''}` },
    ...options,
  });
  return { command, args, status: result.status, signal: result.signal, error: result.error?.code, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}
function succeeded(result) {
  assert.ok(!result.error && result.status === 0 && !result.signal,
    `${result.command} failed (${result.error ?? result.signal ?? result.status}): ${result.stderr}`);
  return result.stdout.trim();
}
function identity() {
  const commit = succeeded(command('git', ['rev-parse', 'HEAD']));
  assert.match(commit, /^[a-f0-9]{40}$/);
  return { commit, tree: succeeded(command('git', ['rev-parse', 'HEAD^{tree}'])),
    dirty: succeeded(command('git', ['status', '--porcelain', '--untracked-files=normal'])) !== '' };
}
function environment() {
  return {
    platform: process.platform, arch: process.arch, machine: machine(), node: process.version,
    executable: process.execPath, kernel: release(), uid: process.getuid?.(),
    os: succeeded(command('/usr/bin/sw_vers', [])),
    model: succeeded(command('/usr/sbin/sysctl', ['-n', 'hw.model'])),
    virtualMachine: succeeded(command('/usr/sbin/sysctl', ['-n', 'kern.hv_vmm_present'])),
    sip: succeeded(command('/usr/bin/csrutil', ['status'])),
    enforced: succeeded(command('/usr/sbin/sysctl', ['-n', 'security.mac.amfi.launch_constraints_enforced'])),
    thirdPartyAllowed: succeeded(command('/usr/sbin/sysctl', ['-n', 'security.mac.amfi.launch_constraints_3rd_party_allowed'])),
  };
}

export async function verifyNativeSecurity({ output, candidate = false } = {}) {
  assert.equal(process.platform, 'darwin', 'This manual gate is macOS-only');
  const destination = output ? resolve(output) : await mkdtemp(join(tmpdir(), 'dragons-native-acceptance-'));
  if (output) {
    assert.ok(isAbsolute(output), 'Evidence directory must be absolute');
    const parent = await realpath(dirname(destination));
    const local = relative(await realpath(root), join(parent, basename(destination)));
    assert.ok(local.startsWith(`..${sep}`) || isAbsolute(local), 'Keep evidence outside the repository');
    await mkdir(destination, { mode: 0o700 }); // Refuse existing evidence: no overwrite.
  }
  const evidence = await realpath(destination);
  const report = { status: 'FAIL', accepted: false, startedAt: new Date().toISOString(), candidate, evidence };
  const record = async (name, value) => writeFile(join(evidence, name), typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  let probe;
  try {
    report.source = identity();
    const status = acceptanceStatus(report.source.dirty, candidate);
    report.environment = environment();
    assertPreconditions(report.environment);
    await validateNativeManifest(root);
    console.log(JSON.stringify({ commit: report.source.commit, ...report.environment, evidence, candidate }));
    const build = command('pnpm', ['build:tests'], { timeout: 180_000 });
    await record('build.json', build); succeeded(build);
    const homes = join(evidence, 'test-homes'); await mkdir(homes, { mode: 0o700 });
    const regressions = command(process.execPath, ['--import', new URL('./test-worker-home.mjs', import.meta.url).href,
      '--test', '--test-reporter=tap', ...nativeRegressionFiles], {
      timeout: 120_000, env: { ...process.env, DRAGONS_TEST_HOMES: homes },
    });
    await record('regressions.tap', regressions.stdout);
    await record('regressions-process.json', { ...regressions, stdout: undefined });
    succeeded(regressions);
    report.regressions = assertRegressions(regressions.stdout);

    const nonce = randomBytes(16).toString('hex');
    probe = join(evidence, `dg-native-${nonce}`);
    const source = join(root, 'tests/fixtures/native-launch-acceptance.c');
    await copyFile(source, join(evidence, 'fixture.c'));
    await copyFile(join(root, 'desktop/native-browser/launcher-parent.plist'), join(evidence, 'parent.plist'));
    const compile = command('/usr/bin/xcrun', ['clang', '-arch', 'arm64', '-mmacosx-version-min=13.3', '-Wall', '-Werror', source, '-o', probe]);
    await record('compile.json', compile); succeeded(compile);
    const baseline = command(probe, [nonce]);
    await record('unconstrained.json', baseline); succeeded(baseline);
    assert.equal(JSON.parse(baseline.stdout).nonce, nonce);
    const sign = command('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', '--options', 'runtime',
      '--identifier', 'org.dragonsagent.native-security-fixture', '--launch-constraint-parent', join(evidence, 'parent.plist'), probe]);
    await record('sign.json', sign); succeeded(sign);
    const verification = command('/usr/bin/codesign', ['--verify', '--strict', probe]);
    await record('signature-verify.json', verification); succeeded(verification);
    const display = command('/usr/bin/codesign', ['--display', '--verbose=5', probe]);
    await record('signature-display.json', display); succeeded(display); assertSignature(display.stderr);
    const hash = sha256(await readFile(probe));
    report.binary = { name: basename(probe), sha256: hash, parentSlot: launchdParentSlot,
      policySha256: sha256(await readFile(join(evidence, 'parent.plist'))), signatureVerified: true };
    const denied = command(probe, [nonce], { timeout: 3000 });
    await record('unauthorized-launch.json', denied); assertDenied(denied);
    report.unauthorized = { denied: true, signal: denied.signal, error: denied.error };

    const label = `org.dragonsagent.native-acceptance.${nonce}`;
    const stdoutPath = join(evidence, 'authorized.stdout');
    const stderrPath = join(evidence, 'authorized.stderr');
    try {
      const submit = command('/bin/launchctl', ['submit', '-l', label, '-o', stdoutPath, '-e', stderrPath, '--', probe, nonce]);
      await record('launchctl-submit.json', submit); succeeded(submit);
      let state, stdout = '';
      for (let attempt = 0; attempt < 50; attempt++) {
        await setTimeout(200);
        state = command('/bin/launchctl', ['list', label]);
        try { stdout = await readFile(stdoutPath, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        if (stdout && state.status === 0 && !/"PID"\s*=/.test(state.stdout)) break;
      }
      await record('launchctl-state.json', state); succeeded(state);
      assert.match(state.stdout, /"LastExitStatus"\s*=\s*0;/, 'Authorized launch must exit successfully');
      assert.doesNotMatch(state.stdout, /"PID"\s*=/, 'Authorized launch is still running');
      const message = JSON.parse(stdout);
      assert.equal(message.nonce, nonce, 'Missing current-run main marker');
      assert.equal(message.parentPid, 1, 'Authorized parent must be launchd');
      assert.ok(Number.isInteger(message.pid) && message.pid > 1);
      report.authorized = { ...message, parent: 'com.apple.xpc.launchd', exitCode: 0 };
    } finally {
      const cleanup = command('/bin/launchctl', ['remove', label]);
      await record('launchctl-cleanup.json', cleanup); succeeded(cleanup);
    }
    assert.equal(sha256(await readFile(probe)), hash, 'Binary changed between negative and positive controls');
    const finalVerify = command('/usr/bin/codesign', ['--verify', '--strict', probe]);
    await record('signature-verify-after.json', finalVerify); succeeded(finalVerify);
    report.binary.sameBytesBothLaunches = true;
    const after = identity();
    assert.deepEqual(after, report.source, 'Source identity changed during native acceptance');
    report.environmentAfter = environment(); assertPreconditions(report.environmentAfter);
    report.status = status;
    report.accepted = status === 'PASS';
  } catch (error) {
    report.failure = error.message;
  } finally {
    // Best-effort targeted telemetry. Missing/withheld events are NOT enforcement evidence.
    if (probe) {
      const logs = command('/usr/bin/log', ['show', '--last', '5m', '--style', 'json', '--info', '--debug', '--predicate',
        `(process == "kernel" OR process == "amfid") AND eventMessage CONTAINS[c] "constraint" AND eventMessage CONTAINS "${basename(probe)}"`], { timeout: 20_000 });
      await record('amfi-events.json', logs);
      let events = [];
      try { events = JSON.parse(logs.stdout); } catch { /* Report unavailable, never infer from sysctl. */ }
      report.amfiEvents = { available: logs.status === 0 && Array.isArray(events) && events.length > 0,
        count: Array.isArray(events) ? events.length : 0, status: logs.status, error: logs.error };
    }
    report.finishedAt = new Date().toISOString();
    await record('report.json', report);
    console.log(`NATIVE_SECURITY_${report.status} ${join(evidence, 'report.json')}`);
  }
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const paths = args.filter(arg => !arg.startsWith('--'));
  assert.ok(paths.length <= 1 && args.filter(arg => arg === '--candidate').length <= 1
    && args.every(arg => arg === '--candidate' || !arg.startsWith('--')), 'Use [--candidate] [absolute-new-evidence-directory]');
  const report = await verifyNativeSecurity({ output: paths[0], candidate: args.includes('--candidate') });
  if (report.status === 'FAIL') process.exitCode = 1;
}
