import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { machine, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptanceStatus, verifyNativeSecurity } from './verify-native-security.mjs';
import { assertFullElectronAcceptance } from './electron-geometry-suite.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
function command(executable, args, extraEnv = {}) {
  const env = { ...process.env };
  // Reporter environment must not redirect current-run evidence elsewhere.
  for (const key of ['PLAYWRIGHT_JSON_OUTPUT_NAME', 'PLAYWRIGHT_JSON_OUTPUT_FILE', 'PLAYWRIGHT_JSON_OUTPUT_DIR']) delete env[key];
  const result = spawnSync(executable, args, {
    cwd: root, encoding: 'utf8', timeout: 600_000, maxBuffer: 32 * 1024 * 1024,
    env: { ...env, PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ''}`, ...extraEnv },
  });
  return { executable, args, status: result.status, signal: result.signal, error: result.error?.code,
    stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}
function succeeded(result) {
  assert.ok(result.status === 0 && !result.signal && !result.error,
    `${result.executable} failed (${result.error ?? result.signal ?? result.status}); see recorded command output`);
  return result.stdout.trim();
}
function identity() {
  return { commit: succeeded(command('git', ['rev-parse', 'HEAD'])),
    tree: succeeded(command('git', ['rev-parse', 'HEAD^{tree}'])),
    dirty: succeeded(command('git', ['status', '--porcelain', '--untracked-files=normal'])) !== '' };
}
export function assertSameCommit(source, native, after) {
  assert.equal(source.dirty, false, 'Clean worktree required');
  assert.match(source.commit, /^[a-f0-9]{40}$/);
  assert.equal(native.status, 'PASS');
  assert.equal(native.accepted, true);
  assert.equal(native.candidate, false);
  assert.deepEqual(native.source, source, 'Native evidence must cover the same clean commit/tree');
  assert.deepEqual(after, source, 'Source changed during physical acceptance');
}

// One manual gate, not a new test runner: reuse the existing native gate and
// unfiltered Playwright suite. No hosted display mutation or runner registration.
export async function verifyMacOSAcceptance(output) {
  assert.equal(process.platform, 'darwin');
  assert.equal(process.arch, 'arm64');
  assert.equal(machine(), 'arm64');
  assert.equal(process.version, 'v22.22.2', 'Use real Node 22.22.2');
  const destination = output ? resolve(output) : await mkdtemp(join(tmpdir(), 'dragons-macos-acceptance-'));
  if (output) {
    assert.ok(isAbsolute(output), 'Evidence directory must be absolute');
    const parent = await realpath(dirname(destination));
    const local = relative(await realpath(root), join(parent, basename(destination)));
    assert.ok(local.startsWith(`..${sep}`) || isAbsolute(local), 'Keep evidence outside the repository');
    await mkdir(destination, { mode: 0o700 });
  }
  const evidence = await realpath(destination);
  const record = (name, value) => writeFile(join(evidence, name), JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  const report = { status: 'FAIL', accepted: false, startedAt: new Date().toISOString(), evidence };
  try {
    report.source = identity();
    acceptanceStatus(report.source.dirty, false);
    console.log(JSON.stringify({ source: report.source, node: process.version, executable: process.execPath, evidence }));
    // Native gate validates physical hardware, SIP and AMFI and builds runtime/tests.
    report.native = await verifyNativeSecurity({ output: join(evidence, 'native') });
    assertSameCommit(report.source, report.native, identity());
    const before = command('/usr/bin/swift', ['scripts/prepare-electron-display.swift', '--check']);
    await record('display-before.json', before); succeeded(before);
    const build = command('pnpm', ['build:desktop-ui']);
    await record('frontend-build.json', build); succeeded(build);
    // Force full mode even if the caller inherited the hosted CI environment.
    // No CLI filters, sharding, retries or repeat options are accepted by this gate.
    const env = { DRAGONS_E2E_ENVIRONMENT: 'full', PLAYWRIGHT_JSON_OUTPUT_NAME: join(evidence, 'inventory.json') };
    const inventory = command('pnpm', ['exec', 'playwright', 'test', '--config', 'desktop/playwright.config.ts', '--list', '--reporter=json'], env);
    await record('inventory-process.json', inventory); succeeded(inventory);
    const run = command('pnpm', ['exec', 'playwright', 'test', '--config', 'desktop/playwright.config.ts', '--reporter=list,json'],
      { ...env, PLAYWRIGHT_JSON_OUTPUT_NAME: join(evidence, 'electron.json') });
    await record('electron-process.json', run); succeeded(run);
    report.electron = assertFullElectronAcceptance(JSON.parse(await readFile(join(evidence, 'electron.json'), 'utf8')),
      JSON.parse(await readFile(join(evidence, 'inventory.json'), 'utf8')));
    const after = command('/usr/bin/swift', ['scripts/prepare-electron-display.swift', '--check']);
    await record('display-after.json', after); succeeded(after);
    assertSameCommit(report.source, report.native, identity());
    report.status = 'PASS';
    report.accepted = true;
  } catch (error) {
    report.failure = error.message;
  } finally {
    report.finishedAt = new Date().toISOString();
    await record('report.json', report);
    console.log(`MACOS_ACCEPTANCE_${report.status} ${join(evidence, 'report.json')}`);
  }
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  assert.ok(args.length <= 1 && args.every(arg => !arg.startsWith('--')), 'Use [absolute-new-evidence-directory]');
  const report = await verifyMacOSAcceptance(args[0]);
  if (!report.accepted) process.exitCode = 1;
}
