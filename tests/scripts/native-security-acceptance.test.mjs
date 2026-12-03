import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptanceStatus, assertDenied, assertPreconditions, assertRegressions, assertSignature, launchdParentSlot } from '../../scripts/verify-native-security.mjs';
import { nativeEnforcementTests, validateNativeManifest } from '../../scripts/native-enforcement-suite.mjs';
import { fileURLToPath } from 'node:url';

const valid = { platform: 'darwin', arch: 'arm64', machine: 'arm64', node: 'v22.22.2', virtualMachine: '0',
  sip: 'System Integrity Protection status: enabled.', enforced: '1', thirdPartyAllowed: '1', uid: 501 };

test('native acceptance prerequisites fail closed on missing, disabled or wrong environment evidence', () => {
  assert.doesNotThrow(() => assertPreconditions(valid));
  for (const key of Object.keys(valid)) {
    assert.throws(() => assertPreconditions({ ...valid, [key]: undefined }), key);
  }
  for (const change of [{ enforced: '0' }, { thirdPartyAllowed: '0' }, { virtualMachine: '1' },
    { sip: 'System Integrity Protection status: disabled.' }, { node: 'v22.22.3' }, { uid: 0 }]) {
    assert.throws(() => assertPreconditions({ ...valid, ...change }));
  }
});

test('exit failure, timeout or main output cannot masquerade as an OS launch denial', () => {
  assert.doesNotThrow(() => assertDenied({ signal: 'SIGKILL', stdout: '' }));
  for (const error of ['EPERM', 'EACCES']) assert.doesNotThrow(() => assertDenied({ error, stdout: '' }));
  for (const result of [{ status: 0 }, { status: 1 }, { signal: 'SIGTERM' }, { error: 'ETIMEDOUT' },
    { signal: 'SIGKILL', stdout: 'entered main' }]) assert.throws(() => assertDenied(result));
});

test('signature evidence requires the exact signed parent slot, not a plist or generic valid signature', () => {
  const display = `Identifier=fixture\n    -9=${launchdParentSlot}\n`;
  assert.doesNotThrow(() => assertSignature(display));
  for (const invalid of ['', 'valid on disk', display.replace(launchdParentSlot, '0'.repeat(64)), display + display]) {
    assert.throws(() => assertSignature(invalid));
  }
});

test('native acceptance requires all 36 regressions, all six named controls and zero skips', async () => {
  await validateNativeManifest(fileURLToPath(new URL('../../', import.meta.url)));
  const tap = Object.values(nativeEnforcementTests).flat().map((name, i) => `ok ${i + 1} - ${name}`).join('\n') +
    '\n# tests 36\n# pass 36\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';
  assert.equal(assertRegressions(tap).pass, 36);
  for (const invalid of [tap.replace('# skipped 0', '# skipped 1'), tap.replace('# pass 36', '# pass 35'),
    tap.replace(/^ok 1 .+\n/, ''), tap + '# tests 36\n', tap.replace('# fail 0', '# fail 1')]) {
    assert.throws(() => assertRegressions(invalid));
  }
});

test('candidate verification is never commit-bound acceptance and dirty acceptance is rejected', () => {
  assert.equal(acceptanceStatus(false, false), 'PASS');
  assert.equal(acceptanceStatus(true, true), 'CANDIDATE_VERIFIED');
  assert.equal(acceptanceStatus(false, true), 'CANDIDATE_VERIFIED');
  assert.throws(() => acceptanceStatus(true, false), /Clean worktree required/);
});
