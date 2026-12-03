import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostedNamePattern, nativeEnforcementTests, validateNativeManifest } from './native-enforcement-suite.mjs';

// Explicit recursive discovery works identically on POSIX and Windows Node 22.
// Do not import fixture/acceptance entrypoints: only *.test.js / *.test.mjs run.
async function discover(directory, suffix) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
    if (entry.isDirectory()) files.push(...await discover(url, suffix));
    else if (entry.isFile() && entry.name.endsWith(suffix)) files.push(fileURLToPath(url));
  }
  return files.sort();
}
const args = process.argv.slice(2);
const suiteOptions = args.filter((arg) => arg.startsWith('--suite='));
const suite = suiteOptions[0]?.slice('--suite='.length) ?? 'all';
const environmentOptions = args.filter((arg) => arg.startsWith('--environment='));
const environment = environmentOptions[0]?.slice('--environment='.length) ?? 'full';
assert.ok(suiteOptions.length <= 1 && ['all', 'terminal', 'desktop'].includes(suite)
  && environmentOptions.length <= 1 && ['full', 'hosted'].includes(environment)
  && args.filter((arg) => arg === '--list').length <= 1
  && args.every((arg) => arg.startsWith('--suite=') || arg.startsWith('--environment=') || arg === '--list'),
'Invalid test runner arguments; use [--suite=all|terminal|desktop] [--environment=full|hosted] [--list]');

const root = fileURLToPath(new URL('../', import.meta.url));
const compiledRoot = new URL('../.test-build/', import.meta.url);
const scriptsRoot = new URL('../tests/', import.meta.url);
// UI-only integrations outside tests/desktop. Shared runtime/provider/LSP tests
// stay in terminal even when they also exercise a Desktop adapter.
const desktopIntegrations = new Set([
  'integration/remote-dashboard.test',
  'integration/personal-browser-adapter.test',
  'integration/personal-browser-extension.test',
  'integration/personal-browser-page.test',
]);
function select(files, base) {
  return files.filter((file) => {
    const path = relative(fileURLToPath(base), file).split(sep).join('/');
    const desktop = path.startsWith('desktop/') || desktopIntegrations.has(path.replace(/\.(?:mjs|js)$/, ''));
    return suite === 'all' || (suite === 'desktop' ? desktop : !desktop);
  });
}
const allCompiled = await discover(compiledRoot, '.test.js');
const allScripts = await discover(scriptsRoot, '.test.mjs');
assert.ok(allCompiled.length > 0, 'No compiled tests found; run pnpm build:tests');
assert.ok(allScripts.length > 0, 'No script regression tests found');
const compiled = select(allCompiled, compiledRoot);
const scripts = select(allScripts, scriptsRoot);
assert.ok(compiled.length + scripts.length > 0, `No tests found for suite ${suite}`);
const paths = (files) => files.map((file) => relative(root, file).split(sep).join('/'));
const deferred = environment === 'hosted'
  ? Object.fromEntries(Object.entries(nativeEnforcementTests).filter(([file]) => paths(scripts).includes(file)))
  : {};
if (environment === 'hosted') await validateNativeManifest(root);
if (args.includes('--list')) {
  console.log(JSON.stringify({ suite, environment, compiled: paths(compiled), scripts: paths(scripts), nativeAcceptance: deferred }, null, 2));
} else {
  console.log(`TEST_DISCOVERY suite=${suite} compiled=${compiled.length} scripts=${scripts.length}`);
  if (environment === 'hosted') {
    console.log('NATIVE_ENFORCEMENT_NOT_VALIDATED: separate physical-Mac acceptance is mandatory before main integration/release.');
    console.log(JSON.stringify({ nativeAcceptance: deferred }));
  }
  const homes = await mkdtemp(join(tmpdir(), 'dragons-test-homes-'));
  try {
    const preload = new URL('./test-worker-home.mjs', import.meta.url).href;
    const ordinary = [...compiled, ...scripts.filter((file) => !Object.hasOwn(deferred, paths([file])[0]))];
    const groups = [
      ...(ordinary.length ? [ordinary] : []),
      ...Object.entries(deferred).map(([file, names]) => [`--test-name-pattern=${hostedNamePattern(names)}`, join(root, file)]),
    ];
    process.exitCode = 0;
    for (const group of groups) {
      const child = spawn(process.execPath, ['--import', preload, '--test', ...group], {
        stdio: 'inherit', env: { ...process.env, DRAGONS_TEST_HOMES: homes },
      });
      const status = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => {
          if (signal) console.error(`Test runner terminated by ${signal}`);
          resolve(code ?? 1);
        });
      });
      if (status !== 0) process.exitCode = status;
    }
  } finally {
    await rm(homes, { recursive: true, force: true });
  }
}
