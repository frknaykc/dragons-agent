import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepareDesktopExecutable, launchDesktop } from '../../scripts/launch-desktop.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'dragons-development-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'Electron.app', 'Contents');
  await mkdir(join(source, 'MacOS'), { recursive: true });
  await mkdir(join(source, 'Resources'));
  const executable = join(source, 'MacOS', 'Electron');
  await writeFile(executable, 'fixture executable');
  await writeFile(join(source, 'Info.plist'), 'fixture plist');
  const icon = join(root, 'icon.icns');
  await writeFile(icon, 'fixture icon');
  const calls = [];
  const options = { executable, icon, outputRoot: join(root, 'output'), platform: 'darwin', run: (file, args) => calls.push({ file, args }) };
  return { root, source, calls, options };
}

test('macOS development identity is applied only to a cached private bundle', async (t) => {
  const f = await fixture(t);
  const executable = await prepareDesktopExecutable(f.options);
  assert.match(executable, /Dragons Agent\.app\/Contents\/MacOS\/Electron$/);
  assert.equal(await readFile(executable, 'utf8'), 'fixture executable');
  assert.equal(await readFile(join(f.source, 'Info.plist'), 'utf8'), 'fixture plist');
  assert.equal(f.calls.length, 5);
  assert.deepEqual(f.calls.slice(0, 4).map(({ args }) => args.slice(0, 4)), [
    ['-replace', 'CFBundleName', '-string', 'Dragons Agent'],
    ['-replace', 'CFBundleDisplayName', '-string', 'Dragons Agent'],
    ['-replace', 'CFBundleIdentifier', '-string', 'com.dragons.agent.development'],
    ['-replace', 'CFBundleIconFile', '-string', 'dragons.icns'],
  ]);
  assert.equal(f.calls[4].file, '/usr/bin/codesign');
  assert.equal(await prepareDesktopExecutable(f.options), executable);
  assert.equal(f.calls.length, 5);
  await writeFile(f.options.icon, 'updated icon');
  assert.notEqual(await prepareDesktopExecutable(f.options), executable);
  assert.equal(f.calls.length, 10);
  assert.equal((await readdir(f.options.outputRoot)).some((name) => name.startsWith('.building-')), false);
});

test('a failed identity/signing step is not cached and staging is removed', async (t) => {
  const f = await fixture(t);
  await assert.rejects(prepareDesktopExecutable({ ...f.options, run: () => { throw new Error('fixture failure'); } }), /fixture failure/);
  assert.deepEqual(await readdir(f.options.outputRoot), []);
  assert.equal(await readFile(f.options.executable, 'utf8'), 'fixture executable');
});

test('launcher rejects missing UI assets before preparing or spawning Electron', async (t) => {
  const f = await fixture(t);
  const output = [];
  const result = await launchDesktop([], { root: f.root, write: (message) => output.push(message),
    prepare: () => assert.fail('missing assets must not prepare Electron'),
    launch: () => assert.fail('missing assets must not spawn Electron') });
  assert.equal(result, 1);
  assert.match(output.join(''), /pnpm build && pnpm build:desktop-ui/);
});

async function launcherFixture(t) {
  const f = await fixture(t);
  for (const name of ['dist/cli/desktop-launch.js', 'dist/desktop/host.js', 'desktop/main.mjs', 'desktop/preload.cjs',
    'desktop/ui/index.html', 'desktop/ui/renderer.js', 'desktop/ui/style.css']) {
    const path = join(f.root, name);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, 'fixture');
  }
  return f;
}

test('launcher preserves explicit arguments and waits for the real monitor result', async (t) => {
  const f = await launcherFixture(t);
  const output = [];
  let launched;
  const result = await launchDesktop(['--workspace=/fixture with spaces', '--literal'], {
    root: f.root, write: (message) => output.push(message),
    resolveElectron: () => 'fixture-source', prepare: async ({ executable }) => { assert.equal(executable, 'fixture-source'); return 'fixture-prepared'; },
    launch: async (file, args) => { launched = { file, args }; return 7; },
  });
  assert.equal(result, 7);
  assert.deepEqual(launched, { file: 'fixture-prepared', args: [join(f.root, 'desktop/main.mjs'), '--workspace=/fixture with spaces', '--literal'] });
  assert.deepEqual(output, [], 'preparation alone never claims readiness');
});

test('launcher preparation errors are bounded and redact native tool details', async (t) => {
  const f = await launcherFixture(t);
  const output = [];
  const result = await launchDesktop([], { root: f.root, write: (message) => output.push(message),
    resolveElectron: () => { throw new Error('private-install-path'); } });
  assert.equal(result, 1);
  assert.match(output.join(''), /Electron bundle could not be prepared/);
  assert.doesNotMatch(output.join(''), /private-install-path/);
});

test('non-macOS launches reuse Electron without touching a bundle', async () => {
  for (const platform of ['win32', 'linux']) {
    assert.equal(await prepareDesktopExecutable({ platform, executable: 'fixture-electron' }), 'fixture-electron');
  }
});
