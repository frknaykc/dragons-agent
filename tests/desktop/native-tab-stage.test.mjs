import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPackage, getRawHeader } from '@electron/asar';
import { stagePairingOnly } from '../../scripts/stage-desktop-chrome.mjs';
import { stageMacTabControl, verifyTabControlStage } from '../../scripts/stage-mac-tab-control.mjs';

const mac = { skip: process.platform !== 'darwin' || process.arch !== 'arm64' };
const opts = { encoding: 'utf8', timeout: 30_000, stdio: ['pipe', 'pipe', 'pipe'] };
const sign = (app, ...flags) => execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', '--options', 'runtime', ...flags, app], opts);
const plist = (path, value) => execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', path, '-'], { ...opts, input: JSON.stringify(value) });
function display(app) {
  const result = spawnSync('/usr/bin/codesign', ['--display', '--architecture', 'arm64', '--verbose=5', app], opts);
  assert.equal(result.status, 0); return result.stderr;
}
const hash = app => /^CDHash=([0-9a-f]{40})$/m.exec(display(app))[1];
const absent = path => assert.rejects(lstat(path), { code: 'ENOENT' });

// Disposable signed stand-in: real resource seal, tiny real ASAR header, fixed
// fuse wire and constrained pairing assets. None of these executables is run.
async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tab-stage-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = join(root, 'Dragons Agent.app'), contents = join(app, 'Contents');
  const resources = join(contents, 'Resources'), archive = join(resources, 'app.asar'), pkg = join(root, 'fixture');
  const name = 'Electron Framework', framework = join(contents, 'Frameworks', `${name}.framework`), version = join(framework, 'Versions/A');
  for (const path of [pkg, resources, join(contents, 'MacOS'), join(version, 'Resources')]) await mkdir(path, { recursive: true });
  await writeFile(join(pkg, 'package.json'), '{}');
  await createPackage(pkg, archive);
  const metadata = { CFBundleExecutable: 'Dragons Agent', CFBundleIdentifier: 'com.dragonsagent.desktop', CFBundlePackageType: 'APPL', CFBundleVersion: '1',
    ElectronAsarIntegrity: { 'Resources/app.asar': { algorithm: 'SHA256', hash: createHash('sha256').update(getRawHeader(archive).headerString).digest('hex') } } };
  plist(join(contents, 'Info.plist'), metadata);
  plist(join(version, 'Resources/Info.plist'), { CFBundleExecutable: name, CFBundleIdentifier: 'com.fixture.framework', CFBundlePackageType: 'FMWK', CFBundleVersion: '1' });
  await symlink('A', join(framework, 'Versions/Current'));
  for (const item of [name, 'Resources']) await symlink(`Versions/Current/${item}`, join(framework, item));
  const clang = (out, src, ...args) => execFileSync('/usr/bin/xcrun', ['clang', '-arch', 'arm64', '-x', 'c', ...args, '-', '-o', out], { ...opts, input: src });
  function setWire(bits) {
    clang(join(version, name), `const char wire[] = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX" "\\1\\10" "${bits}";`, '-dynamiclib');
    sign(framework);
  }
  setWire('11101100');
  clang(join(contents, 'MacOS/Dragons Agent'), 'int main(void) { return 99; }');
  await stagePairingOnly(join(resources, 'chrome-pair'));
  const jit = join(root, 'jit.plist'); plist(jit, { 'com.apple.security.cs.allow-jit': true });
  const seal = (...flags) => sign(app, '--entitlements', jit, ...flags);
  seal();
  return { root, app, archive, metadata, seal, setWire, helper: join(root, 'Dragons Tab Control.app'), pair: join(root, 'chrome-pair'),
    launcher: join(root, 'chrome-pair/Reader Launcher.app') };
}

test('stage refuses GUI and path boundary violations before publishing either sidecar', mac, async t => {
  const { app, root, archive, metadata, setWire, seal, helper, pair } = await fixture(t);
  const pin = hash(app), original = await readFile(archive);
  await writeFile(archive, Buffer.concat([original, Buffer.from('tamper')]));
  await assert.rejects(stageMacTabControl(app), /codesign/);
  assert.equal(hash(app), pin, 'invalid seal was not repaired');
  await writeFile(archive, original);
  const ents = join(root, 'invalid.plist');
  for (const entitlement of ['com.apple.security.automation.apple-events', 'com.apple.security.get-task-allow']) {
    plist(ents, { [entitlement]: true }); sign(app, '--entitlements', ents);
    await assert.rejects(stageMacTabControl(app), /Only allow-jit/);
  }
  for (const bits of ['11111100', '11100100', '11101000', '01101100']) {
    setWire(bits); seal(); await assert.rejects(stageMacTabControl(app), /archive\/inspector\/worker fuses/);
  }
  setWire('11101100');
  const info = join(app, 'Contents/Info.plist');
  plist(info, { ...metadata, NSAppleEventsUsageDescription: 'Forbidden on GUI' }); seal();
  await assert.rejects(stageMacTabControl(app), /NSAppleEventsUsageDescription/);
  plist(info, metadata); seal();
  const alias = join(root, 'alias'); await symlink(root, alias);
  await assert.rejects(stageMacTabControl(join(alias, 'Dragons Agent.app')), /canonical/);
  await absent(pair); await absent(helper);
  await symlink(app, helper);
  await assert.rejects(stageMacTabControl(app), { code: 'EEXIST' });
  assert.ok((await lstat(helper)).isSymbolicLink()); await absent(pair);
});

test('stage signs separate constrained roles, preserves the GUI pin, and rejects changes to signed artifacts', mac, async t => {
  const { app, root, helper, launcher, seal, pair } = await fixture(t), guiPin = hash(app);
  const pins = await stageMacTabControl(app);
  assert.deepEqual(pins, { gui: guiPin, launcher: hash(launcher), helper: hash(helper) });
  assert.deepEqual(await readdir(pair), ['Reader Launcher.app']);
  for (const [artifact, executable] of [[launcher, 'desktop-read-launcher'], [helper, 'tab-agent']]) {
    assert.deepEqual(await readdir(join(artifact, 'Contents/MacOS')), [executable]);
    assert.match(display(artifact), /^\s*-9=3cdf43290db1fafad1c525f135bef73f54033bf03927cd7336419ac268b28e33$/m);
    const xml = execFileSync('/usr/bin/codesign', ['--display', '--xml', '--entitlements', '-', artifact], opts);
    const ents = xml.trim() ? JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], { ...opts, input: xml })) : {};
    assert.deepEqual(ents, artifact === helper ? { 'com.apple.security.automation.apple-events': true } : {});
  }
  // Verify the binary contains the *other role's* final pin (not an ambient or test pin).
  const launcherBinary = await readFile(join(launcher, 'Contents/MacOS/desktop-read-launcher'));
  assert.ok(launcherBinary.includes(guiPin));
  assert.ok(launcherBinary.includes('Dragons Tab Control.app/Contents/MacOS/tab-agent'), 'tab-specific launcher, not reader mode');
  const binary = await readFile(join(helper, 'Contents/MacOS/tab-agent'));
  assert.ok(binary.includes(pins.launcher));
  const { macChromeAutomationSource } = await import('../../dist/desktop/mac-chrome-driver.js');
  assert.ok(binary.includes(Buffer.from(macChromeAutomationSource)) || binary.includes(Buffer.from(macChromeAutomationSource, 'utf16le')), 'compiled helper contains exact script');
  await assert.rejects(stageMacTabControl(app), { code: 'EEXIST' });
  await verifyTabControlStage(app, pins);

  const ents = join(root, 'helper.plist'); plist(ents, { 'com.apple.security.automation.apple-events': true });
  sign(helper, '--entitlements', ents); // Equivalent metadata and entitlement, missing kernel parent policy.
  await assert.rejects(verifyTabControlStage(app, pins), /launchd parent constraint/);
  const parent = new URL('../../desktop/native-browser/launcher-parent.plist', import.meta.url);
  plist(ents, { 'com.apple.security.automation.apple-events': true, 'com.apple.security.cs.allow-jit': true });
  sign(helper, '--entitlements', ents, '--launch-constraint-parent', fileURLToPath(parent));
  await assert.rejects(verifyTabControlStage(app, pins), /sidecar entitlements/);
  await writeFile(join(app, 'Contents/Resources/new-build'), 'another sealed build'); seal();
  await assert.rejects(verifyTabControlStage(app, pins), /Signed GUI no longer matches the compiled pin/);
  assert.ok(!(await readdir(root)).some(name => name.startsWith('.tab-build-')));
});
