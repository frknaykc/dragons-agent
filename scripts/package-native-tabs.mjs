// Build a local, non-relocatable Installer package. Never installs or launches it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageMacTabControl, verifyTabControlStage } from './stage-mac-tab-control.mjs';

assert.ok(process.platform === 'darwin' && process.arch === 'arm64', 'macOS arm64 required');
const cwd = fileURLToPath(new URL('../', import.meta.url));
const run = (cmd, args) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
const artifacts = resolve(cwd, 'desktop-artifacts'); await mkdir(artifacts, { recursive: true });
const out = await mkdtemp(join(artifacts, 'native-tabs-'));
for (const target of ['build', 'build:desktop-ui']) run('pnpm', [target]);
run('pnpm', ['exec', 'electron-builder', '--config', 'electron-builder.native-tabs.cjs', `--config.directories.output=${out}`, '--mac', '--arm64', '--dir', '--publish', 'never']);
const stage = join(out, 'mac-arm64'), app = join(stage, 'Dragons Agent.app');
await chmod(stage, 0o700);
const pins = await stageMacTabControl(app);
await chmod(join(app, 'Contents/Resources/chrome-pair/read-review-helper'), 0o755);
for (const name of ['chrome-pair', 'Dragons Tab Control.app']) await chmod(join(stage, name), 0o755);
await verifyTabControlStage(app, pins);
run(process.execPath, ['scripts/verify-desktop-package.mjs', join(app, 'Contents/Resources/app.asar')]);
await chmod(stage, 0o755);
const components = join(out, 'components.plist');
await writeFile(components, '<plist version="1.0"><array/></plist>'); // No bundle relocation, including an existing Dragons app.
const version = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8')).version;
const pkg = join(out, 'Dragons Agent – Chrome Tabs.pkg');
const target = '/Library/Application Support/Dragons Tab Control';
run('/usr/bin/pkgbuild', ['--root', stage, '--component-plist', components, '--identifier', 'com.dragonsagent.local.tabs', '--version', version,
  '--install-location', target, '--ownership', 'recommended', pkg]);
// Inspect the installer, not only the input directory. No scripts or bundle relocation.
const expanded = join(out, 'package-info'); run('/usr/sbin/pkgutil', ['--expand-full', pkg, expanded]);
const info = await readFile(join(expanded, 'PackageInfo'), 'utf8');
assert.ok(info.includes(`install-location="${target}"`) && !/<(?:bundle|scripts)(?:\s|>)/.test(info));
const entries = execFileSync('/usr/bin/lsbom', ['-p', 'fMu', join(expanded, 'Bom')], { encoding: 'utf8', maxBuffer: 1024 * 1024 }).trimEnd().split('\n');
assert.ok(entries.length > 100);
const paths = new Set(entries.map(line => line.split('\t')[0]));
for (const line of entries) {
  const [path, mode, uid] = line.split('\t');
  const item = path.replace(/\/\._([^/]+)$/, '/$1'); // Installer stores AppleDouble metadata alongside each real entry.
  assert.ok(paths.has(item) && (item === '.' || /^\.\/(?:Dragons Agent\.app|Dragons Tab Control\.app|chrome-pair)(?:\/|$)/.test(item)));
  assert.equal(uid, '0');
  if (!mode.startsWith('l')) assert.ok(mode[5] !== 'w' && mode[8] !== 'w' && mode[7] === 'r', `Unexpected package mode on ${path}`);
}
const extracted = join(expanded, 'Payload');
assert.deepEqual((await readdir(extracted)).sort(), ['Dragons Agent.app', 'Dragons Tab Control.app', 'chrome-pair']);
await chmod(extracted, 0o700); await verifyTabControlStage(join(extracted, 'Dragons Agent.app'), pins);
console.log(pkg);
