
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageReviewHelper } from './stage-review-helper.mjs';
import { macArchiveFuses } from './verify-desktop-mac-boundary.mjs';

export default async function afterPack(context) {
  const { electronPlatformName, arch, appOutDir, packager } = context;
  const { Arch } = await import('electron-builder');
  if (electronPlatformName !== 'darwin' || arch !== Arch.arm64) return;
  const nativeTabs = packager.config.extraMetadata?.dragonsNativeTabs === true;
  await packager.addElectronFuses(context, macArchiveFuses(nativeTabs));
  const dir = join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents/Resources/chrome-pair');
  await stagePairingOnly(dir, nativeTabs);
}

export async function stagePairingOnly(dir, nativeTabs = false) {
  await mkdir(dir); await mkdir(join(dir, 'extension'));
  const scratch = await mkdtemp(join(tmpdir(), 'dg-build-'));
  try {
    const source = fileURLToPath(new URL('../desktop/native-browser/chrome-pair.m', import.meta.url));
    const build = (output, flags) => execFileSync('/usr/bin/xcrun', ['clang', '-arch', 'arm64', '-mmacosx-version-min=13.3', '-fobjc-arc', '-Wall', '-Werror', ...flags, source, '-framework', 'Security', '-framework', 'Foundation', '-o', output], { timeout: 30000 });
    const native = join(scratch, 'helper'); build(native, []);
    await stageReviewHelper(dir, 'chrome', await readFile(native)); await unlink(join(dir, 'parent.plist'));
    build(join(dir, 'verify-peer'), ['-DDESKTOP_VERIFIER', '-DDRAGONS_PAIRING_ONLY', ...(nativeTabs ? ['-DDRAGONS_VERIFY_TAB_AGENT'] : [])]);
    // The packaged helper and popup are pairing-only. Never stage the development
    // reader manifest/worker: supported Electron workers share this executable.
    for (const name of ['manifest.json', 'pair.html']) await copyFile(new URL(`./desktop-chrome-pair/${name}`, import.meta.url), join(dir, 'extension', name));
    await copyFile(new URL('../desktop/style.css', import.meta.url), join(dir, 'extension/popup.css'));
    await copyFile(new URL('../desktop/personal-browser/chrome-pair/pair.mjs', import.meta.url), join(dir, 'extension/pair.mjs'));
  } finally { await rm(scratch, { recursive: true, force: true }); }
}
