// Opt-in local stage only. Never called by a packaging hook. Start with a trusted,
// already sealed GUI in a private build directory; no signing key or launch required.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { auditMacDesktopBoundary } from './verify-desktop-mac-boundary.mjs';

const source = name => fileURLToPath(new URL(`../desktop/${name}`, import.meta.url));
const parentPolicy = source('native-browser/launcher-parent.plist');
// Signed launchd parent requirement, CodeDirectory special slot -9 (see launch-contract.md).
const parentSlot = '3cdf43290db1fafad1c525f135bef73f54033bf03927cd7336419ac268b28e33';
const launcherName = 'Reader Launcher.app', helperName = 'Dragons Tab Control.app';
const appleEvents = { 'com.apple.security.automation.apple-events': true };
const bundle = (name, id, exe) => ({ CFBundleName: name, CFBundleIdentifier: id, CFBundleExecutable: exe,
  CFBundlePackageType: 'APPL', CFBundleVersion: '1', LSUIElement: true });
const launcherInfo = bundle('Reader Launcher', 'com.dragonsagent.tablauncher', 'desktop-read-launcher');
const helperInfo = { ...bundle('Dragons Tab Control', 'com.dragonsagent.tabcontrol', 'tab-agent'),
  NSAppleEventsUsageDescription: 'List or select tabs in Google Chrome for an origin you approve in Dragons Agent.' };
const opts = { encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'],
  env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL: 'C', ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) } };
const codesign = (...args) => execFileSync('/usr/bin/codesign', args, opts);
const plist = (args, input) => execFileSync('/usr/bin/plutil', args, { ...opts, input });
const info = app => JSON.parse(plist(['-convert', 'json', '-o', '-', join(app, 'Contents/Info.plist')]));
const putPlist = (file, obj) => plist(['-convert', 'xml1', '-o', file, '-'], JSON.stringify(obj));

function signature(app, identifier, constrained = false) {
  codesign('--verify', '--deep', '--strict', app);
  const display = spawnSync('/usr/bin/codesign', ['--display', '--architecture', 'arm64', '--verbose=5', app], opts);
  if (display.error) throw display.error;
  assert.equal(display.status, 0, 'Cannot inspect final arm64 signature');
  assert.equal(/^Identifier=(.+)$/m.exec(display.stderr)?.[1], identifier, 'Unexpected signing identifier');
  assert.match(display.stderr, /^CodeDirectory .*flags=0x[\da-f]+\([^)]*\bruntime\b[^)]*\)/m, 'Hardened runtime required');
  if (constrained) assert.deepEqual([...display.stderr.matchAll(/^\s*-9=(\S+)$/gm)].map(m => m[1]), [parentSlot], 'Missing or wrong signed launchd parent constraint');
  const cdhash = /^CDHash=([0-9a-f]{40})$/m.exec(display.stderr)?.[1];
  assert.ok(cdhash, 'No final arm64 CDHash');
  const xml = codesign('--display', '--architecture', 'arm64', '--xml', '--entitlements', '-', app);
  return { cdhash, entitlements: xml.trim() ? JSON.parse(plist(['-convert', 'json', '-o', '-', '-'], xml)) : {} };
}

async function stageRoot(gui) {
  assert.ok(process.platform === 'darwin' && process.arch === 'arm64', 'Local stage requires macOS arm64');
  assert.ok(basename(gui) === 'Dragons Agent.app' && await realpath(gui) === gui, 'Expected canonical absolute Dragons Agent.app path');
  const root = dirname(gui), st = await lstat(root);
  assert.ok(!root.split('/').some(p => /\.app$/i.test(p) || p.toLowerCase() === 'applications') &&
    st.isDirectory() && st.uid === process.getuid() && (st.mode & 0o077) === 0, 'Expected private staging directory, outside any installed app');
  return root;
}

async function guiPin(gui) {
  const executable = join(gui, 'Contents/MacOS/Dragons Agent');
  assert.equal(await realpath(executable), executable, 'GUI image must not be a symlink');
  assert.equal(info(gui).CFBundleExecutable, 'Dragons Agent', 'Unexpected GUI executable');
  const { cdhash, entitlements } = signature(gui, 'com.dragonsagent.desktop');
  if (Object.hasOwn(entitlements, 'com.apple.security.cs.disable-library-validation')) {
    assert.deepEqual(entitlements, { 'com.apple.security.cs.allow-jit': true, 'com.apple.security.cs.disable-library-validation': true });
    const { verifyNativeTabLibraries } = await import('./native-tab-libraries.mjs');
    await verifyNativeTabLibraries(gui);
  } else assert.deepEqual(entitlements, Object.hasOwn(entitlements, 'com.apple.security.cs.allow-jit') ? { 'com.apple.security.cs.allow-jit': true } : {}, 'Only allow-jit may appear on GUI main without library constraints');
  // Mirror the launcher's exact unambiguous v1 wire, including inspector OFF.
  const framework = join(gui, 'Contents/Frameworks/Electron Framework.framework/Electron Framework');
  const actual = await realpath(framework);
  assert.ok(actual.startsWith(`${gui}/Contents/Frameworks/Electron Framework.framework/`));
  const stat = await lstat(actual);
  assert.ok(stat.isFile() && stat.size >= 64 && stat.size <= 1024 ** 3, 'Invalid Electron framework size');
  const bytes = await readFile(actual), sentinel = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
  const index = bytes.indexOf(sentinel), off = index + sentinel.length, n = bytes[off + 1];
  assert.ok(index >= 0 && bytes.lastIndexOf(sentinel) === index && bytes[off] === 1 && n >= 6 &&
    off + 2 + n <= bytes.length && bytes[off + 2] === 49 && bytes.toString('latin1', off + 5, off + 8) === '011',
  'Invalid Electron archive/inspector/worker fuses');
  // Existing package audit also checks actual archive integrity, pairing-only nested
  // tools and the absence of Apple event capabilities throughout the sealed GUI.
  await auditMacDesktopBoundary(gui);
  return cdhash;
}

async function verifySidecar(app, metadata, expectedEntitlements) {
  const image = join(app, 'Contents/MacOS', metadata.CFBundleExecutable);
  assert.equal(await realpath(image), image, 'Sidecar image must not be a symlink');
  assert.deepEqual(info(app), metadata, 'Unexpected sidecar Info.plist');
  const { cdhash, entitlements } = signature(app, metadata.CFBundleIdentifier, true);
  assert.deepEqual(entitlements, expectedEntitlements, 'Unexpected signed sidecar entitlements');
  return cdhash;
}

function scriptHeader(text) {
  assert.ok(typeof text === 'string' && text.length > 0 && text.length <= 64 * 1024 && !text.includes('\0') && text.isWellFormed(), 'Expected built-in tab automation source; rebuild dist first');
  // Fixed-width octal escapes preserve every UTF-8 byte, including regex backslashes;
  // no quote, newline, trigraph or C escape in the source can terminate the literal.
  const literal = Array.from(Buffer.from(text), byte => `\\${byte.toString(8).padStart(3, '0')}`).join('');
  return `static NSString * const DGTabScript = @"${literal}";\n`;
}

async function makeApp(app, metadata, native, flags, frameworks, entitlements) {
  const bin = join(app, 'Contents/MacOS');
  await mkdir(bin, { recursive: true });
  putPlist(join(app, 'Contents/Info.plist'), metadata);
  execFileSync('/usr/bin/xcrun', ['clang', '-arch', 'arm64', '-mmacosx-version-min=13.3', '-fobjc-arc', '-Wall', '-Werror',
    ...flags, source(native), ...frameworks.flatMap(name => ['-framework', name]), '-o', join(bin, metadata.CFBundleExecutable)], opts);
  codesign('--force', '--sign', '-', '--timestamp=none', '--options', 'runtime', '--launch-constraint-parent', parentPolicy,
    ...(entitlements ? ['--entitlements', entitlements] : []), app);
}

// Pins returned by staging describe that specific build; they are not publisher authentication.
export async function verifyTabControlStage(gui, expected) {
  const root = await stageRoot(gui);
  assert.equal(await guiPin(gui), expected.gui, 'Signed GUI no longer matches the compiled pin');
  assert.equal(await verifySidecar(join(root, 'chrome-pair', launcherName), launcherInfo, {}), expected.launcher, 'Signed launcher no longer matches the compiled pin');
  assert.equal(await verifySidecar(join(root, helperName), helperInfo, appleEvents), expected.helper, 'Signed helper no longer matches the staged pin');
}

export async function stageMacTabControl(gui) {
  const root = await stageRoot(gui);
  const pins = { gui: await guiPin(gui) };
  const scratch = await mkdtemp(join(root, '.tab-build-'));
  const claimed = [];
  try {
    // Exclusive mkdir refuses even empty directories and dangling symlinks. Never
    // clean up a pre-existing path. No code is published until both apps verify.
    const pair = join(root, 'chrome-pair'), helper = join(root, helperName);
    for (const dir of [pair, helper]) { await mkdir(dir, { mode: 0o700 }); claimed.push(dir); }
    const launcherBuild = join(scratch, launcherName), helperBuild = join(scratch, helperName);
    await makeApp(launcherBuild, launcherInfo, 'native-browser/desktop-read-launcher.m',
      [`-DDRAGONS_LOCAL_GUI_CDHASH="${pins.gui}"`, '-DDRAGONS_TAB_CONTROL'], ['Foundation', 'Security']);
    pins.launcher = await verifySidecar(launcherBuild, launcherInfo, {});
    const { macChromeAutomationSource } = await import('../dist/desktop/mac-chrome-driver.js');
    await writeFile(join(scratch, 'tab-script.h'), scriptHeader(macChromeAutomationSource), { flag: 'wx' });
    const ents = join(scratch, 'tab-entitlements.plist');
    putPlist(ents, appleEvents);
    await makeApp(helperBuild, helperInfo, 'native-tabs/tab-agent.m',
      [`-DDRAGONS_TAB_LAUNCHER_CDHASH="${pins.launcher}"`, '-I', scratch], ['OSAKit', 'Security', 'Foundation', 'AppKit'], ents);
    pins.helper = await verifySidecar(helperBuild, helperInfo, appleEvents);
    await rename(launcherBuild, join(pair, launcherName));
    await rename(join(helperBuild, 'Contents'), join(helper, 'Contents'));
    await verifyTabControlStage(gui, pins);
    return pins;
  } catch (error) {
    for (const dir of claimed.reverse()) await rm(dir, { recursive: true, force: true });
    throw error;
  } finally { await rm(scratch, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw new Error('Usage: node scripts/stage-mac-tab-control.mjs "/absolute/private-stage/Dragons Agent.app"');
  console.log(JSON.stringify(await stageMacTabControl(process.argv[2])));
}
