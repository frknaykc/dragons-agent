import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assertNoAppleEventEntitlements, auditMacAutomationBoundary } from '../../scripts/verify-desktop-mac-boundary.mjs';

test('shared Electron identities may not declare even target-specific Apple event entitlements', () => {
  assert.doesNotThrow(() => assertNoAppleEventEntitlements({ 'com.apple.security.cs.allow-jit': true }, 'fixture'));
  for (const key of ['com.apple.security.automation.apple-events', 'com.apple.security.scripting-targets',
    'com.apple.security.temporary-exception.apple-events', 'com.apple.security.temporary-exception.apple-events:before:10.8']) {
    assert.throws(() => assertNoAppleEventEntitlements({ [key]: ['com.google.Chrome'] }, 'fixture'), /Apple event entitlement/);
  }
});

test('artifact audit inspects a nested helper signature and usage description, without running it', {
  skip: process.platform !== 'darwin' || process.arch !== 'arm64',
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mac-automation-package-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const contents = join(dir, 'Contents'), nested = join(contents, 'Frameworks/Test Helper.app/Contents');
  const bin = join(nested, 'MacOS'), helper = join(bin, 'test-helper');
  await mkdir(bin, { recursive: true });
  await copyFile('/usr/bin/true', helper);
  const sign = (...args) => execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', ...args, helper], { stdio: 'pipe' });
  sign();
  assert.equal(await auditMacAutomationBoundary(contents), 1);

  const plist = key => `<plist version="1.0"><dict><key>${key}</key><false/></dict></plist>`;
  await writeFile(join(nested, 'Info.plist'), plist('NSAppleEventsUsageDescription'));
  await assert.rejects(auditMacAutomationBoundary(contents), /NSAppleEventsUsageDescription/);
  await rm(join(nested, 'Info.plist'));
  // A false entitlement grants nothing. Reject its declaration to prove the scanner
  // actually inspected the signed helper and not the builder's source template.
  const entitlements = join(dir, 'fixture.plist');
  await writeFile(entitlements, plist('com.apple.security.automation.apple-events'));
  sign('--entitlements', entitlements);
  await chmod(helper, 0o644);
  await assert.rejects(auditMacAutomationBoundary(contents), /Apple event entitlement.*test-helper/);
});
