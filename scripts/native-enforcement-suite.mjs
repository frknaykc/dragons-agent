import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Exact top-level tests, not whole files: all neighbouring native tests stay hosted.
// This manifest routes tests; it never changes their assertions or skip options.
export const nativeEnforcementTests = {
  'tests/integration/chrome-launch-authority.test.mjs': [
    'release gate requires an unambiguous archive-integrity/inspector wire and keeps worker mode enabled',
    'local sidecar authenticates a sealed ad-hoc build, not its name, current path contents or ambient pin',
  ],
  'tests/integration/chrome-read-broker.test.mjs': [
    'native identity: wrong extension origin, copied helper, copied Desktop, legacy ticket',
  ],
  'tests/integration/personal-browser-package.test.mjs': [
    'macOS stages browser-specific parent-constrained native helpers without granting native access',
  ],
  'tests/integration/personal-browser-parent-probe.test.mjs': [
    'parent probe stages one exact extension, no page permissions, no host registration',
  ],
  'tests/desktop/native-tab-agent.test.mjs': [
    'one attested GUI, one bounded frame and a revocable lease, without live automation',
  ],
};
export const nativeRegressionFiles = Object.keys(nativeEnforcementTests);
export const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function hostedNamePattern(names) {
  // Node also matches ancestors: never match its synthetic <root>, which
  // would otherwise select every descendant despite the negative lookahead.
  return `^(?!(?:<root>|${names.map(escapePattern).join('|')})$).+$`;
}

// A rename/deletion must fail routing rather than silently drop security coverage.
export async function validateNativeManifest(root) {
  for (const [file, names] of Object.entries(nativeEnforcementTests)) {
    const source = await readFile(join(root, file), 'utf8');
    for (const name of names) {
      const declarations = [`test('${name}',`, `test(${JSON.stringify(name)},`];
      const count = declarations.reduce((total, declaration) => total + source.split(declaration).length - 1, 0);
      assert.equal(count, 1, `Native enforcement manifest drift: ${file}: ${name}`);
    }
  }
}
