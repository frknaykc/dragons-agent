import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdir, mkdtemp, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { readReviewExecutable, stageReviewHelper } from '../../scripts/stage-review-helper.mjs';

const mac = { skip: process.platform !== 'darwin' || process.arch !== 'arm64', timeout: 25000 };
const native = 'desktop/native-browser/';
function cdhash(target) {
  const r = spawnSync('/usr/bin/codesign', ['-dvvv', target], { encoding: 'utf8' });
  assert.equal(r.status, 0); return /^CDHash=([0-9a-f]{40})$/m.exec(r.stderr)[1];
}
function compile(source, target, defines, objc = true) {
  execFileSync('/usr/bin/xcrun', ['clang', '-arch', 'arm64', '-mmacosx-version-min=13.3', '-Wall', '-Werror', ...defines,
    ...(objc ? ['-fobjc-arc', '-framework', 'Foundation', '-framework', 'Security'] : []), source, '-o', target]);
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', '--options', 'runtime', target], { stdio: 'pipe' });
  return cdhash(target);
}
function frame(m) { const b = Buffer.from(JSON.stringify(m)), h = Buffer.alloc(4); h.writeUInt32LE(b.length); return Buffer.concat([h, b]); }
async function fixture(t, { wrongPin = false, sharedAddress = false } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ca-')));
  const dir = join(root, 'Contents/Resources/chrome-pair'), gui = join(root, 'Contents/MacOS/Dragons Agent');
  const bin = join(dir, 'Reader Launcher.app/Contents/MacOS');
  const extension = join(dir, 'extension'), launcher = join(bin, 'desktop-read-launcher'), helper = join(dir, 'read-review-helper');
  const children = new Set();
  t.after(async () => {
    await Promise.all([...children].map(async c => { if (c.exitCode === null && c.signalCode === null) { const exit = once(c, 'exit'); c.kill(); await exit; } }));
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(extension, { recursive: true }); await mkdir(bin, { recursive: true }); await mkdir(join(root, 'Contents/MacOS'));
  await mkdir(join(root, `dg-cr-${process.getuid()}`), { mode: 0o700 });
  const def = (k, v) => `-D${k}=${JSON.stringify(v)}`, parent = def('DRAGONS_TEST_AUTHORITY_PARENT', root);
  const guiHash = compile('tests/fixtures/chrome-authority-gui.c', gui, [def('TEST_ROOT', root)], false);
  const routing = sharedAddress ? [parent, '-DDRAGONS_TEST_ADDRESS_COLLISION'] : [parent];
  const hash = compile(native + 'desktop-read-launcher.m', launcher, [...routing, def('DRAGONS_TEST_GUI_CDHASH', guiHash)]);
  compile(native + 'chrome-pair.m', helper, [...routing, def('DRAGONS_LAUNCHER_CDHASH', wrongPin ? 'f'.repeat(40) : hash)]);
  const id = [...createHash('sha256').update(extension).digest('hex').slice(0, 32)].map(h => 'abcdefghijklmnop'[parseInt(h, 16)]).join('');
  const origin = `chrome-extension://${id}/`;
  function run(file, args, options) {
    const child = spawn(file, args, { cwd: root, env: {}, ...options }); children.add(child); return child;
  }
  const launch = () => run(launcher, [], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'], env: {
    PATH: root, HOME: root, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: 'synthetic', DRAGONS_RUNTIME_URL: 'synthetic', SYNTHETIC_DEBUGGER: '1',
  } });
  async function marked(name, owner) {
    for (let i = 0; i < 200; i++) {
      if (await access(join(root, name)).then(() => true, () => false)) return;
      if (owner && (owner.exitCode !== null || owner.signalCode !== null)) assert.fail(`process ended before ${name}: ${owner.exitCode ?? owner.signalCode}`);
      await sleep(15);
    }
    assert.fail(`missing fixture event: ${name}`);
  }
  function port(type) {
    const child = run(helper, [origin], { stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks = []; child.stdout.on('data', b => chunks.push(b));
    const done = once(child, 'close'); child.stdin.on('error', () => {}); child.stdin.write(frame({ type, installation: randomUUID() }));
    return { child, done, output: () => Buffer.concat(chunks) };
  }
  return { root, gui, launcher, launch, run, marked, port };
}

test('fixed launch: sanitized child receives link/read; losing the signed authority revokes an idle native port', mac, async t => {
  const f = await fixture(t), authority = f.launch(); await f.marked('sanitized', authority); await f.marked('listening', authority);
  const link = f.port('chrome-link-v1'); assert.deepEqual(await link.done, [0, null]); assert.deepEqual(link.output(), frame({ type: 'linked' }));
  const reader = f.port('chrome-read-v2'), selectionId = '00000000-0000-4000-8000-000000000001'; let offset = 0;
  async function next() {
    const stream = reader.child.stdout;
    while (reader.output().length < offset + 4 || reader.output().length < offset + 4 + reader.output().readUInt32LE(offset)) {
      await Promise.race([once(stream, 'data'), reader.done.then(() => assert.fail('read ended early'))]);
    }
    const start = offset + 4; offset = start + reader.output().readUInt32LE(offset);
    return JSON.parse(reader.output().subarray(start, offset));
  }
  assert.deepEqual(await next(), { type: 'select' });
  reader.child.stdin.write(frame({ type: 'selection', selectionId, origin: 'https://www.iana.org' }));
  assert.deepEqual(await next(), { type: 'read', selectionId });
  reader.child.stdin.write(frame({ type: 'result', text: 'synthetic fixture only' }));
  assert.deepEqual(await next(), { type: 'select' }); await f.marked('read');
  const exit = once(authority, 'exit'); authority.kill('SIGKILL'); await exit;
  assert.deepEqual(await reader.done, [1, null]); await f.marked('lease-ended');
});

test('identical directly started image cannot borrow a concurrent genuine launch; arguments are not launch authority', mac, async t => {
  const f = await fixture(t, { sharedAddress: true });
  assert.equal(spawnSync(f.launcher, ['--inspect'], { env: {}, timeout: 3000 }).status, 1);
  const other = f.run(f.gui, [], { env: { DIRECT_FIXTURE: '1', DRAGONS_CHROME_READER_LAUNCH: '1' } }); await f.marked('listening', other);
  const authority = f.launch(); await f.marked('collision', authority);
  const port = f.port('chrome-link-v1'); assert.deepEqual(await port.done, [1, null]); assert.equal(port.output().length, 0);
  await f.marked('empty-close', other); await assert.rejects(access(join(f.root, 'first-byte')), { code: 'ENOENT' });
});

test('incorrect launcher pin rejects the real GUI before its first protocol byte', mac, async t => {
  const f = await fixture(t, { wrongPin: true }), authority = f.launch(); await f.marked('listening', authority);
  const port = f.port('chrome-link-v1'); assert.deepEqual(await port.done, [1, null]); assert.equal(port.output().length, 0);
  await f.marked('empty-close', authority); await assert.rejects(access(join(f.root, 'first-byte')), { code: 'ENOENT' });
});

test('release gate requires an unambiguous archive-integrity/inspector wire and keeps worker mode enabled', mac, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ca-'))), probe = join(root, 'check');
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'Contents/Frameworks/Electron Framework.framework'), file = join(dir, 'Electron Framework');
  await mkdir(dir, { recursive: true });
  compile('tests/fixtures/chrome-authority-archive.m', probe, []);
  const wire = (values, version = 1) => Buffer.concat([Buffer.alloc(64), Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'), Buffer.from([version, values.length]), Buffer.from(values)]);
  const ok = wire('11101100');
  for (const [b, result] of [[ok, 0], [wire('11111100'), 1], [wire('11100100'), 1], [wire('11101000'), 1], [wire('01101100'), 1],
    [wire('11101100', 2), 1], [Buffer.concat([ok, ok]), 1], [ok.subarray(0, -6), 1]]) {
    await writeFile(file, b); assert.equal(spawnSync(probe, [root], { env: {}, timeout: 3000 }).status, result);
  }
  // Ordinary direct execution is not the release bootstrap.
  compile(native + 'desktop-read-launcher.m', probe, []);
  assert.equal(spawnSync(probe, [], { env: {}, timeout: 3000 }).status, 1);
  constrainLauncher(probe);
});

function constrainLauncher(probe) {
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', '--options', 'runtime', '--launch-constraint-parent', native + 'launcher-parent.plist', probe], { stdio: 'pipe' });
  const signature = spawnSync('/usr/bin/codesign', ['--display', '--verbose=5', probe], { encoding: 'utf8' });
  assert.equal(signature.status, 0); assert.match(signature.stderr, /^\s*-9=3cdf43290db1fafad1c525f135bef73f54033bf03927cd7336419ac268b28e33$/m);
  const denied = spawnSync(probe, [], { env: {}, timeout: 3000 });
  assert.ok(denied.signal === 'SIGKILL' || ['EPERM', 'EACCES'].includes(denied.error?.code));
}

// Sidecar layout: seal the *complete* app first. Nothing that contains its pin
// is written inside it. All code and resource bytes are disposable stand-ins.
test('local sidecar authenticates a sealed ad-hoc build, not its name, current path contents or ambient pin', mac, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ca-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = join(root, 'Dragons Agent.app'), contents = join(app, 'Contents');
  const framework = join(contents, 'Frameworks/Electron Framework.framework'), version = join(framework, 'Versions/A');
  const bin = join(root, 'chrome-pair/Reader Launcher.app/Contents/MacOS'), probe = join(bin, 'probe');
  const archive = join(contents, 'Resources/app.asar'), image = 'Dragons Agent', library = 'Electron Framework';
  for (const d of [bin, join(contents, 'MacOS'), join(contents, 'Resources'), join(version, 'Resources')]) await mkdir(d, { recursive: true });
  function plist(path, value) { execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', path, '-'], { input: JSON.stringify(value) }); }
  function clang(output, flags, input) { execFileSync('/usr/bin/xcrun', ['clang', '-arch', 'arm64', '-x', 'c', ...flags, '-', '-o', output], { input }); }
  function sign(target, flags = ['--options', 'runtime']) {
    execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', ...flags, target], { stdio: 'pipe' });
  }
  const info = { CFBundleExecutable: image, CFBundlePackageType: 'APPL', CFBundleIdentifier: 'com.dragonsagent.desktop',
    CFBundleVersion: '1', ElectronAsarIntegrity: { 'Resources/app.asar': { algorithm: 'SHA256', hash: 'a'.repeat(64) } } };
  plist(join(contents, 'Info.plist'), info);
  plist(join(version, 'Resources/Info.plist'), { CFBundleExecutable: library, CFBundlePackageType: 'FMWK', CFBundleIdentifier: 'com.fixture.framework', CFBundleVersion: '1' });
  await symlink('A', join(framework, 'Versions/Current'));
  for (const name of [library, 'Resources']) await symlink(`Versions/Current/${name}`, join(framework, name));
  function setWire(bits) {
    clang(join(version, library), ['-dynamiclib'], `const char wire[] = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX" "\\1\\10" "${bits}";`);
    sign(framework);
  }
  setWire('11101100');
  clang(join(contents, 'MacOS', image), [], 'int main(void) { return 99; }'); // Never run.
  await writeFile(archive, 'fixture resource'); sign(app);
  function verifyApp() { execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]); }
  verifyApp();
  const pin = cdhash(app);
  function build(pin) { compile('tests/fixtures/chrome-authority-local-probe.m', probe, pin === undefined ? [] : [`-DDRAGONS_LOCAL_GUI_CDHASH=${JSON.stringify(pin)}`]); }
  function check(allowed, label) {
    const r = spawnSync(probe, [], { encoding: 'utf8', timeout: 3000, env: { DRAGONS_LOCAL_GUI_CDHASH: cdhash(app), DRAGONS_CHROME_READER_LAUNCH: '1' } });
    assert.equal(r.status, allowed ? 0 : 1, label); assert.equal(r.stdout.trim(), allowed ? `cdhash H"${pin}"` : '', label);
  }
  build(pin); check(true, 'pinned final ad-hoc app');
  const launcher = join(bin, 'desktop-read-launcher'), helperInput = join(root, 'helper-input');
  compile(native + 'desktop-read-launcher.m', launcher, [`-DDRAGONS_LOCAL_GUI_CDHASH=${JSON.stringify(pin)}`]);
  constrainLauncher(launcher); // Even the correct local pin cannot authorize a direct launch.
  compile(native + 'chrome-pair.m', helperInput, [`-DDRAGONS_LAUNCHER_CDHASH=${JSON.stringify(cdhash(launcher))}`]);
  await stageReviewHelper(join(root, 'chrome-pair'), 'chrome', await readReviewExecutable(helperInput));
  verifyApp(); check(true, 'signing both sidecars leaves final app seal intact');
  await rename(app, `${app}.moved`); await symlink(`${app}.moved`, app); check(false, 'same app through symlink');
  await unlink(app); await rename(`${app}.moved`, app);
  const extra = join(version, 'Resources/unsealed.txt');
  await writeFile(extra, 'unsealed nested file'); check(false, 'broken nested framework seal');
  await unlink(extra); check(true, 'restored nested framework');
  await writeFile(archive, 'changed resource'); assert.equal(cdhash(app), pin); check(false, 'broken resource seal');
  sign(app); verifyApp(); assert.notEqual(cdhash(app), pin); check(false, 'valid newly sealed app, stale build pin');
  build(); check(false, 'no build pin even with ambient pin');
  build('invalid'); check(false, 'malformed build pin');
  function rejectMatching(label) { verifyApp(); build(cdhash(app)); check(false, label); }
  plist(join(contents, 'Info.plist'), { ...info, CFBundleIdentifier: 'com.fixture.other' }); sign(app); rejectMatching('wrong bundle identifier');
  sign(app, ['--options', 'runtime', '--identifier', info.CFBundleIdentifier]); rejectMatching('signature identifier cannot stand in for wrong plist ID');
  plist(join(contents, 'Info.plist'), { ...info, ElectronAsarIntegrity: 'malformed' }); sign(app); rejectMatching('malformed archive metadata');
  plist(join(contents, 'Info.plist'), info); sign(app, []); rejectMatching('no hardened runtime');
  const entitlements = join(root, 'entitlements.plist'); plist(entitlements, { 'com.apple.security.get-task-allow': true });
  sign(app, ['--options', 'runtime', '--entitlements', entitlements]); rejectMatching('debug entitlement');
  setWire('11111100'); sign(app); rejectMatching('inspector fuse enabled');
});
