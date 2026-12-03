import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { assertFullElectronAcceptance, electronCases, electronEnvironment, geometryPattern,
  physicalGeometryTests, validateGeometryManifest } from '../../scripts/electron-geometry-suite.mjs';
import { assertSameCommit } from '../../scripts/verify-macos-acceptance.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
async function inventory(environment) {
  const env = { ...process.env };
  for (const key of ['PLAYWRIGHT_JSON_OUTPUT_NAME', 'PLAYWRIGHT_JSON_OUTPUT_FILE', 'PLAYWRIGHT_JSON_OUTPUT_DIR', 'DRAGONS_E2E_ENVIRONMENT']) delete env[key];
  if (environment !== undefined) env.DRAGONS_E2E_ENVIRONMENT = environment;
  const temporary = await mkdtemp(join(tmpdir(), 'dragons-electron-inventory-'));
  env.PLAYWRIGHT_JSON_OUTPUT_NAME = join(temporary, 'inventory.json');
  try {
    const result = spawnSync('pnpm', ['exec', 'playwright', 'test', '--config', 'desktop/playwright.config.ts', '--list', '--reporter=json'],
      { cwd: root, env, encoding: 'utf8', timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });
    return { ...result, report: result.status === 0 ? JSON.parse(await readFile(env.PLAYWRIGHT_JSON_OUTPUT_NAME, 'utf8')) : undefined };
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
const key = ({ file, title }) => `${file}: ${title}`;

test('real Playwright routing preserves all 29 tests and partitions only four physical scenarios', async () => {
  const full = await inventory();
  assert.equal(full.status, 0, full.stderr);
  const hosted = await inventory('hosted');
  assert.equal(hosted.status, 0, hosted.stderr);
  assert.match(hosted.stderr, /ELECTRON_GEOMETRY_NOT_VALIDATED: 4 scenarios/);
  const all = electronCases(full.report);
  const selected = electronCases(hosted.report);
  assert.equal(all.length, 29);
  assert.equal(selected.length, 25);
  const geometry = all.filter(({ file, title }) => geometryPattern.test(`${file} ${title}`));
  assert.deepEqual(geometry.map(key).sort(), physicalGeometryTests.map(key).sort());
  assert.deepEqual([...selected, ...geometry].map(key).sort(), all.map(key).sort());
  assert.equal(new Set([...selected, ...geometry].map(key)).size, 29);
  assert.equal(selected.filter(item => item.file === 'desktop.spec.ts').length, 2);
  assert.equal(selected.filter(item => item.file === 'sidebar-metrics.spec.ts').length, 1);
  assert.equal(selected.filter(item => item.file === 'panel-resize.spec.ts').length, 1);
  assert.equal(selected.filter(item => item.file === 'statistics.spec.ts').length, 2);
  const invalid = await inventory('typo');
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /Unknown Electron environment/);
});

test('geometry routing fails closed on a renamed/deleted scenario, without excluding neighbours', async () => {
  assert.equal(electronEnvironment(), 'full');
  assert.throws(() => electronEnvironment(''), /Unknown Electron environment/);
  await validateGeometryManifest(root);
  const temporary = await mkdtemp(join(tmpdir(), 'dragons-geometry-manifest-'));
  try {
    await mkdir(join(temporary, 'tests/frontend/e2e'), { recursive: true });
    for (const { file } of physicalGeometryTests) {
      await writeFile(join(temporary, 'tests/frontend/e2e', file), await readFile(join(root, 'tests/frontend/e2e', file)));
    }
    await validateGeometryManifest(temporary);
    const first = physicalGeometryTests[0];
    const path = join(temporary, 'tests/frontend/e2e', first.file);
    await writeFile(path, (await readFile(path, 'utf8')).replace(first.title, 'renamed scenario'));
    await assert.rejects(validateGeometryManifest(temporary), /manifest drift/);
  } finally { await rm(temporary, { recursive: true, force: true }); }
});

test('physical Electron acceptance rejects partial, skipped, flaky, duplicated and failed reports', () => {
  const specs = Array.from({ length: 29 }, (_, i) => ({ file: 'fixture.spec.ts', title: `case ${i}`, tests: [{
    expectedStatus: 'passed', status: 'expected', results: [{ status: 'passed' }],
  }] }));
  const valid = { config: { metadata: { environment: 'full', node: 'v22.22.2' } },
    suites: [{ specs }], errors: [], stats: { expected: 29, unexpected: 0, flaky: 0, skipped: 0 } };
  assert.equal(assertFullElectronAcceptance(valid, valid).pass, 29);
  for (const mutate of [
    r => { r.config.metadata.environment = 'hosted'; },
    r => { r.config.metadata.node = 'v22.22.3'; },
    r => r.suites[0].specs.pop(),
    r => { r.suites[0].specs[1] = r.suites[0].specs[0]; },
    r => { r.suites[0].specs[0].tests[0].results[0].status = 'skipped'; },
    r => { r.suites[0].specs[0].tests[0].results[0].status = 'failed'; },
    r => { r.suites[0].specs[0].tests[0].expectedStatus = 'failed'; },
    r => { r.suites[0].specs[0].tests[0].status = 'flaky'; },
    r => r.suites[0].specs[0].tests[0].results.push({ status: 'passed' }),
    r => r.errors.push({ message: 'runner error' }),
    r => { r.stats.skipped = 1; },
  ]) {
    const invalid = structuredClone(valid); mutate(invalid);
    assert.throws(() => assertFullElectronAcceptance(invalid, valid));
  }
  assert.throws(() => assertFullElectronAcceptance(valid, { suites: [] }));
});

test('combined physical acceptance rejects stale, dirty or candidate native evidence', () => {
  const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), dirty: false };
  const native = { source, status: 'PASS', accepted: true, candidate: false };
  assert.doesNotThrow(() => assertSameCommit(source, native, source));
  for (const change of [{ accepted: false }, { candidate: true }, { status: 'FAIL' },
    { source: { ...source, commit: 'c'.repeat(40) } }, { source: { ...source, dirty: true } }]) {
    assert.throws(() => assertSameCommit(source, { ...native, ...change }, source));
  }
  assert.throws(() => assertSameCommit(source, native, { ...source, dirty: true }));
  assert.throws(() => assertSameCommit({ ...source, dirty: true }, native, source));
});
