import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { access, copyFile, cp, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

/** A private development bundle gives macOS a real Dock identity. Never modify
 * Electron in node_modules, the installed app, or the user's Dock preferences. */
export async function prepareDesktopExecutable({ executable, icon, outputRoot, platform = process.platform,
  run = (file, args) => execFileSync(file, args, { stdio: 'pipe', timeout: 30_000, maxBuffer: 64 * 1024 }) }) {
  if (platform !== 'darwin') return executable;
  const source = dirname(dirname(dirname(executable)));
  const fingerprint = createHash('sha256').update('dragons-desktop-development-v1')
    .update(executable).update(await readFile(join(source, 'Contents', 'Info.plist')))
    .update(await readFile(icon)).digest('hex').slice(0, 20);
  const destination = join(outputRoot, fingerprint);
  const appName = 'Dragons Agent.app';
  const relativeExecutable = join(appName, 'Contents', 'MacOS', 'Electron');
  const binary = join(destination, relativeExecutable);
  try { await access(binary); return binary; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await mkdir(outputRoot, { recursive: true });
  const staging = await mkdtemp(join(outputRoot, '.building-'));
  try {
    const bundle = join(staging, appName);
    await cp(source, bundle, { recursive: true, verbatimSymlinks: true });
    const plist = join(bundle, 'Contents', 'Info.plist');
    for (const [key, value] of Object.entries({
      CFBundleName: 'Dragons Agent', CFBundleDisplayName: 'Dragons Agent',
      CFBundleIdentifier: 'com.dragons.agent.development', CFBundleIconFile: 'dragons.icns',
    })) run('/usr/bin/plutil', ['-replace', key, '-string', value, plist]);
    await copyFile(icon, join(bundle, 'Contents', 'Resources', 'dragons.icns'));
    // Re-sign only the private copy after changing its resources. This is local
    // ad-hoc development signing, not distribution signing or notarization.
    run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', bundle]);
    try { await rename(staging, destination); }
    catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
      await access(binary); // A concurrent launcher published the same bundle.
    }
    return binary;
  } finally { await rm(staging, { recursive: true, force: true }); }
}

export async function launchDesktop(args = [], options = {}) {
  const projectRoot = options.root ?? root;
  const write = options.write ?? ((message) => process.stderr.write(message));
  // No automatic installs or builds: stale/missing prerequisites are actionable errors.
  try {
    for (const name of ['dist/cli/desktop-launch.js', 'dist/desktop/host.js', 'desktop/main.mjs', 'desktop/preload.cjs',
      'desktop/ui/index.html', 'desktop/ui/renderer.js', 'desktop/ui/style.css']) await access(join(projectRoot, name));
  } catch {
    write('Desktop assets are missing. Run pnpm build && pnpm build:desktop-ui, or use dragons --terminal.\n');
    return 1;
  }
  let executable;
  try {
    executable = await (options.prepare ?? prepareDesktopExecutable)({
      executable: (options.resolveElectron ?? (() => createRequire(import.meta.url)('electron')))(),
      icon: join(projectRoot, 'desktop', 'icon.icns'),
      outputRoot: join(projectRoot, 'desktop-artifacts', 'development'),
    });
  } catch {
    write('Desktop Electron bundle could not be prepared. Check the local Electron installation and macOS signing tools; use dragons --terminal for the CLI.\n');
    return 1;
  }
  const { launchDesktopProcess } = await import('../dist/cli/desktop-launch.js');
  return (options.launch ?? launchDesktopProcess)(executable, [join(projectRoot, 'desktop', 'main.mjs'), ...args], { write });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = await launchDesktop(process.argv.slice(2)).catch(() => {
    console.error('Desktop launcher failed. Use dragons --terminal for the CLI.'); return 1;
  });
}
