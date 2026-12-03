import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, open, readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { verifyReviewHelper } from './stage-review-helper.mjs';

const opts = { encoding: 'utf8', timeout: 60000, maxBuffer: 1024 * 1024 };
const parsePlist = (args, input) => JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', ...args], { ...opts, input }));

// RunAsNode workers use the main executable. A user decision made for that
// identity is not a grant to one approved tool call, origin, or Chrome tab.
export function assertNoAppleEventEntitlements(entitlements, path) {
  assert.ok(entitlements && typeof entitlements === 'object' && !Array.isArray(entitlements));
  for (const key of Object.keys(entitlements)) {
    assert.doesNotMatch(key, /^com\.apple\.security\.(?:automation\.apple-events|scripting-targets|temporary-exception\.apple-events)(?::|$)/,
      `Apple event entitlement ${key} on ${path}`);
  }
}

const machOMagic = new Set(['feedface', 'cefaedfe', 'feedfacf', 'cffaedfe', 'cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca']);
async function isMachO(path) {
  const file = await open(path, 'r');
  try {
    const bytes = Buffer.alloc(4);
    return (await file.read(bytes, 0, 4, 0)).bytesRead === 4 && machOMagic.has(bytes.toString('hex'));
  } finally { await file.close(); }
}

// Inspect final signed code, including inherited Electron helpers, the pairing
// binaries and framework subprocesses. Do not execute any app or request TCC.
export async function auditMacAutomationBoundary(contents) {
  let inspected = 0;
  async function visit(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { await visit(path); continue; }
      if (!entry.isFile()) continue; // Framework symlink aliases are not separate signed code.
      if (entry.name === 'Info.plist') {
        assert.ok(!Object.hasOwn(parsePlist([path]), 'NSAppleEventsUsageDescription'), `Unexpected NSAppleEventsUsageDescription on ${path}`);
      }
      // Signing authority follows the bytes even if the packaged mode is non-executable.
      if (!await isMachO(path)) continue;
      execFileSync('/usr/bin/codesign', ['--verify', '--strict', path], opts);
      const xml = execFileSync('/usr/bin/codesign', ['--display', '--architecture', 'arm64', '--xml', '--entitlements', '-', path], { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
      assertNoAppleEventEntitlements(xml.trim() ? parsePlist(['-'], xml) : {}, path);
      inspected++;
    }
  }
  await visit(contents);
  assert.ok(inspected > 0, 'No signed arm64 code inspected');
  return inspected;
}

// Resolve exactly the fuse implementation that our pinned builder uses to sign the app.
function builderFuses() {
  const builderRequire = createRequire(createRequire(import.meta.url).resolve('electron-builder'));
  return createRequire(builderRequire.resolve('app-builder-lib'))('@electron/fuses');
}
export function macArchiveFuses(nativeTabs = false) {
  const { FuseVersion, FuseV1Options: Fuse } = builderFuses();
  return { version: FuseVersion.V1, [Fuse.OnlyLoadAppFromAsar]: true, [Fuse.EnableEmbeddedAsarIntegrityValidation]: true,
    ...(nativeTabs && { [Fuse.EnableNodeCliInspectArguments]: false, [Fuse.EnableNodeOptionsEnvironmentVariable]: false }) };
}

export async function auditPairingOnly(dir) {
  assert.ok((await lstat(dir)).isDirectory());
  assert.deepEqual((await readdir(dir)).sort(), ['extension', 'read-review-helper', 'verify-peer']);
  const ext = join(dir, 'extension');
  assert.ok((await lstat(ext)).isDirectory());
  assert.deepEqual((await readdir(ext)).sort(), ['manifest.json', 'pair.html', 'pair.mjs', 'popup.css']);
  for (const name of ['manifest.json', 'pair.html', 'pair.mjs', 'popup.css']) assert.ok((await lstat(join(ext, name))).isFile());
  const manifest = JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest).sort(), ['action', 'incognito', 'manifest_version', 'minimum_chrome_version', 'name', 'permissions', 'version']);
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.incognito, 'not_allowed');
  assert.deepEqual(manifest.action, { default_popup: 'pair.html' });
  assert.deepEqual(manifest.permissions, ['nativeMessaging']);
  for (const [name, readerMarker] of [['read-review-helper', 'dg-cr-'], ['verify-peer', '--lock-directory']]) {
    assert.ok((await lstat(join(dir, name))).isFile());
    assert.ok(!(await readFile(join(dir, name))).includes(readerMarker), 'Reader capability in pairing-only native package');
  }
  verifyReviewHelper(dir, 'chrome');
}

export async function auditMacDesktopBoundary(app) {
  const { getRawHeader, extractFile } = await import('@electron/asar');
  const { FuseVersion, FuseV1Options: Fuse, getCurrentFuseWire } = builderFuses();
  const contents = join(app, 'Contents');
  const archive = join(contents, 'Resources/app.asar');
  // Static integrity, not publisher authentication: local builds are ad-hoc signed.
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], opts);
  const signature = spawnSync('/usr/bin/codesign', ['--display', '--architecture', 'arm64', '--verbose=2', app], opts);
  assert.equal(signature.status, 0, 'Cannot inspect main executable signing flags');
  assert.match(signature.stderr, /^CodeDirectory .* flags=0x[\da-f]+\([^)]*\bruntime\b[^)]*\)/m, 'Hardened Runtime required for the shared Electron executable');
  await auditMacAutomationBoundary(contents);
  const info = parsePlist([join(contents, 'Info.plist')]);
  assert.equal(info.CFBundleIdentifier, 'com.dragonsagent.desktop');
  assert.deepEqual(info.ElectronAsarIntegrity?.['Resources/app.asar'], {
    algorithm: 'SHA256', hash: createHash('sha256').update(getRawHeader(archive).headerString).digest('hex'),
  });
  const wire = await getCurrentFuseWire(app);
  assert.equal(wire.version, FuseVersion.V1);
  for (const fuse of [Fuse.OnlyLoadAppFromAsar, Fuse.EnableEmbeddedAsarIntegrityValidation]) assert.equal(wire[fuse], '1'.charCodeAt(0), `Missing archive fuse: ${Fuse[fuse]}`);
  // Kanban and the existing synthetic native-store acceptance depend on this.
  // It is a compatibility assertion, never evidence that the JS host is trusted.
  assert.equal(wire[Fuse.RunAsNode], '1'.charCodeAt(0), 'Packaged worker mode unavailable');
  await auditPairingOnly(join(contents, 'Resources/chrome-pair'));
  const metadata = JSON.parse(extractFile(archive, 'package.json').toString('utf8'));
  if (metadata.dragonsNativeTabs === true) {
    const { verifyNativeTabLibraries } = await import('./native-tab-libraries.mjs');
    await verifyNativeTabLibraries(app);
    assert.notEqual(metadata.dragonsChromeSession, true);
    for (const fuse of [Fuse.EnableNodeCliInspectArguments, Fuse.EnableNodeOptionsEnvironmentVariable]) assert.equal(wire[fuse], '0'.charCodeAt(0));
    assert.ok((await readFile(join(contents, 'Resources/chrome-pair/verify-peer'))).includes('--tab-agent'));
    return { signedResourcesVerified: true, asarIntegrity: true, chromeAccess: 'native-tab-client' };
  }
  return { signedResourcesVerified: true, asarIntegrity: true, chromeAccess: metadata.dragonsChromeSession === true ? 'explicit-tab-session' : 'pairing-only' };
}

export default async function afterSign({ electronPlatformName, arch, appOutDir, packager }) {
  const { Arch } = await import('electron-builder');
  if (electronPlatformName === 'darwin' && arch === Arch.arm64) await auditMacDesktopBoundary(join(appOutDir, `${packager.appInfo.productFilename}.app`));
}
