import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { stagePairingOnly } from '../../scripts/stage-desktop-chrome.mjs';
import { auditPairingOnly } from '../../scripts/verify-desktop-mac-boundary.mjs';

test('macOS distribution stages a constrained pairing helper and no page reader', {
  skip: process.platform !== 'darwin' || process.arch !== 'arm64',
}, async t => {
  const appOutDir = await mkdtemp(join(tmpdir(), 'pair-package-'));
  t.after(() => rm(appOutDir, { recursive: true, force: true }));
  const resources = join(appOutDir, 'Fixture.app/Contents/Resources');
  await mkdir(resources, { recursive: true });
  const dir = join(resources, 'chrome-pair');
  await stagePairingOnly(dir);
  await auditPairingOnly(dir);
  const file = join(dir, 'extension/manifest.json');
  const manifest = JSON.parse(await readFile(file));
  await writeFile(file, JSON.stringify({ ...manifest, optional_host_permissions: ['https://example.invalid/*'] }));
  await assert.rejects(auditPairingOnly(dir), assert.AssertionError);
});
