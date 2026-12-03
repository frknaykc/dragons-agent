import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { escapePattern } from './native-enforcement-suite.mjs';

// Exact scenarios, not whole files. Sidebar's corrected outer-box measurement
// and the other desktop.spec.ts scenarios remain in the hosted partition.
export const physicalGeometryTests = [
  { file: 'chat-reference.spec.ts', title: 'six chat references retain their geometry, keyboard actions and historical patch across three widths', reason: 'Exact 720px content height across 720/1100/1680px widths' },
  { file: 'plugin-management.spec.ts', title: 'Plugins real host: CLI/Desktop pins, EXECUTE consent, update, restart, stale consent and removal', reason: 'Exact 720px native outer height and dialog containment' },
  { file: 'inspector.spec.ts', title: 'reference inspector fits existing widths with inert populated presentation fixtures', reason: '1680×900 content, viewport >=1280 and active inspector split' },
  { file: 'desktop.spec.ts', title: 'local React Desktop preserves routing, session, inert stream, deny/allow, cancel and resume', reason: '1680×900 content and active inspector split before narrow-layout assertions' },
];

export const geometryPattern = new RegExp(`(?:^| )(?:${physicalGeometryTests.map(({ file, title }) => `${escapePattern(file)} ${escapePattern(title)}`).join('|')})$`);

export function electronEnvironment(value = 'full') {
  assert.ok(['full', 'hosted'].includes(value), `Unknown Electron environment: ${value}`);
  return value;
}

export async function validateGeometryManifest(root) {
  for (const { file, title } of physicalGeometryTests) {
    const source = await readFile(join(root, 'tests/frontend/e2e', file), 'utf8');
    const declarations = [`test('${title}',`, `test(${JSON.stringify(title)},`];
    const count = declarations.reduce((total, declaration) => total + source.split(declaration).length - 1, 0);
    assert.equal(count, 1, `Electron geometry manifest drift: ${file}: ${title}`);
  }
}

export function electronCases(report) {
  return (report.suites ?? []).flatMap(function visit(suite) {
    return [...(suite.specs ?? []).flatMap(spec => (spec.tests ?? []).map(test => ({
      file: spec.file.replaceAll('\\', '/').split('/').at(-1), title: spec.title, test,
    }))), ...(suite.suites ?? []).flatMap(visit)];
  });
}

export function assertFullElectronAcceptance(report, inventory) {
  for (const result of [report, inventory]) {
    assert.equal(result.config.metadata.environment, 'full', 'Acceptance must use the full Electron profile');
    assert.equal(result.config.metadata.node, 'v22.22.2', 'Playwright must run under real Node 22.22.2');
    assert.deepEqual(result.errors, [], 'Electron runner errors are not acceptance');
  }
  const expected = electronCases(inventory).map(({ file, title }) => `${file}: ${title}`).sort();
  assert.equal(expected.length, 29, 'Full Electron inventory must contain all 29 scenarios');
  assert.equal(new Set(expected).size, 29, 'Electron inventory must be unambiguous');
  const cases = electronCases(report);
  assert.deepEqual(cases.map(({ file, title }) => `${file}: ${title}`).sort(), expected, 'Partial/duplicate Electron suite is not acceptance');

  for (const { title, test } of cases) {
    assert.equal(test.expectedStatus, 'passed', `Unexpected expected status: ${title}`);
    assert.equal(test.status, 'expected', `Not a clean pass: ${title}`);
    assert.equal(test.results.length, 1, `Retries are not clean acceptance: ${title}`);
    assert.equal(test.results[0].status, 'passed', `Not executed successfully: ${title}`);
  }
  for (const [key, count] of Object.entries({ expected: 29, unexpected: 0, flaky: 0, skipped: 0 })) {
    assert.equal(report.stats[key], count, `Wrong Electron total: ${key}`);
  }
  return { tests: 29, pass: 29, fail: 0, skipped: 0, flaky: 0 };
}
