// Only the arm64 local native-tab distribution uses this rule. macOS 14+
// enforces its signed library constraint even without a developer Team ID.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const frameworks = 'Contents/Frameworks/';
const electron = `${frameworks}Electron Framework.framework/Versions/A/`;
const addons = 'Contents/Resources/app.asar.unpacked/node_modules/@napi-rs/';
const libraries = [`${electron}Electron Framework`, `${electron}Libraries/libffmpeg.dylib`, `${electron}Libraries/libvk_swiftshader.dylib`,
  ...['ReactiveObjC', 'Squirrel', 'Mantle'].map(x => `${frameworks}${x}.framework/Versions/A/${x}`),
  `${addons}canvas-darwin-arm64/skia.darwin-arm64.node`, `${addons}keyring-darwin-arm64/keyring.darwin-arm64.node`];
const opts = { encoding: 'utf8', timeout: 60000, stdio: ['pipe', 'pipe', 'pipe'] };
async function pins(app) {
  return Promise.all(libraries.map(async rel => {
    const path = join(app, rel);
    assert.equal(await realpath(path), path);
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', path], opts);
    const out = spawnSync('/usr/bin/codesign', ['--display', '--architecture', 'arm64', '--verbose=4', path], opts);
    assert.equal(out.status, 0);
    const hash = /^CDHash=([a-f0-9]{40})$/m.exec(out.stderr)?.[1]; assert.ok(hash);
    return Buffer.from(hash, 'hex').toString('base64');
  }));
}
async function withRule(app, action) {
  const dir = await mkdtemp(join(tmpdir(), 'dg-lib-'));
  try {
    const file = join(dir, 'libraries.plist');
    const hashes = await pins(app);
    await writeFile(file, `<plist version="1.0"><dict><key>cdhash</key><dict><key>$in</key><array>${hashes.map(h => `<data>${h}</data>`).join('')}</array></dict></dict></plist>`);
    await action(file, dir);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
const sign = (image, file, extra = []) => execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', '--options', 'runtime', ...extra, '--library-constraint', file, image], opts);
function slot(path) {
  const res = spawnSync('/usr/bin/codesign', ['--display', '--architecture', 'arm64', '--verbose=5', path], opts);
  assert.equal(res.status, 0);
  const value = /^\s*-11=([a-f0-9]{64})$/m.exec(res.stderr)?.[1];
  assert.ok(value && !/^0+$/.test(value), 'Missing signed library constraint'); return value;
}
export async function verifyNativeTabLibraries(app) {
  await withRule(app, async (file, dir) => {
    const reference = join(dir, 'reference'); await copyFile('/usr/bin/true', reference);
    sign(reference, file); assert.equal(slot(app), slot(reference), 'Wrong signed library allowlist');
  });
}
export default async function afterNativeTabSign({ appOutDir, packager }) {
  const app = join(appOutDir, `${packager.appInfo.productFilename}.app`);
  await withRule(app, async file => sign(app, file, ['--entitlements', fileURLToPath(new URL('../desktop/native-tabs/gui.plist', import.meta.url))]));
  const { auditMacDesktopBoundary } = await import('./verify-desktop-mac-boundary.mjs');
  await auditMacDesktopBoundary(app);
}
