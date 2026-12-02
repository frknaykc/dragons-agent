// Usage: TMPDIR=<scratch> node scripts/verify-computer-use-hidden.mjs <unpacked mac-arm64 test bundle.app>
// A hidden Electron fixture, not the production entry point (which explicitly shows/focuses its window).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFile } from '@electron/asar';
import electron from 'electron';

assert.equal(process.platform, 'darwin'); assert.equal(process.arch, 'arm64');
assert.equal(process.argv.length, 3);
const repo = fileURLToPath(new URL('../', import.meta.url));
const scratch = await realpath(tmpdir());
const bundle = await realpath(resolve(process.argv[2]));
assert.ok(bundle.startsWith(scratch + sep), 'Use a newly built scratch bundle, not an installed or existing project bundle.');
assert.ok(bundle.endsWith('/mac-arm64/Dragons Agent.app'));
assert.equal(spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]).status, 0);
const archive = await realpath(join(bundle, 'Contents/Resources/app.asar'));
assert.ok(archive.startsWith(bundle + sep));
const inputs = ['desktop/main.mjs', 'desktop/preload.cjs', 'dist/agent.js', 'dist/desktop/host.js',
  'dist/computer-use.js', 'dist/tool-catalog.js', 'dist/desktop/owned-computer-driver.js', 'desktop/ui/index.html', 'desktop/ui/style.css', 'desktop/ui/renderer.js'];
for (const name of inputs) assert.ok(extractFile(archive, name).equals(await readFile(join(repo, name))), `Stale package: ${name}`);
console.log(`ASAR_SHA256=${createHash('sha256').update(await readFile(archive)).digest('hex')} verified_inputs=${inputs.length}`);
const root = await mkdtemp(join(scratch, 'dragons-computer-hidden-'));
try {
  for (const name of ['electron', 'logs', 'tmp', 'Library']) await mkdir(join(root, name));
  const fixture = fileURLToPath(new URL('../tests/fixtures/owned-computer-hidden.mjs', import.meta.url));
  const result = spawnSync(electron, [`--user-data-dir=${join(root, 'electron')}`, fixture], { cwd: root,
    env: { HOME: root, CFFIXED_USER_HOME: root, USERPROFILE: root, TMPDIR: join(root, 'tmp'), XDG_CONFIG_HOME: join(root, 'config'),
      PATH: '/usr/bin:/bin', DRAGONS_COMPUTER_ARCHIVE: archive, DRAGONS_COMPUTER_FIXTURE: root },
    timeout: 30000, killSignal: 'SIGKILL', encoding: 'utf8' });
  // Do not print native logs, page contents, pixels or tool outputs.
  const evidence = (result.stdout || '').split('\n').filter(line => /^(COMPUTER_(PASS|FAIL) [a-z0-9_-]+)$/.test(line));
  for (const line of evidence) console.log(line);
  assert.equal(result.status, 0, `Hidden package-source fixture did not pass (signal: ${result.signal ?? 'none'}).`);
  assert.deepEqual(evidence, ['owned_button_and_revision_only', 'board_command_discovery', 'runtime_deny_no_consent_or_effect',
    'allow_once_refresh_effect', 'fresh_denial', 'stale_revision_after_consent', 'moved_target_refused', 'cancel_ignores_late_consent',
    'approval_blocks_snapshot', 'stable_overlay_metadata_only', 'zero_capture_page_calls', 'completed']
    .map(label => `COMPUTER_PASS ${label}`));
} finally { await rm(root, { recursive: true, force: true }); }
