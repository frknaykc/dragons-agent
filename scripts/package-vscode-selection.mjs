// Build an offline, dependency-free VSIX for the macOS manual test bundle.
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

if (process.argv.length !== 3) throw new Error('Usage: node scripts/package-vscode-selection.mjs <new-output.vsix>');
const out = resolve(process.argv[2]);
const source = new URL('../extensions/vscode-selected-text/', import.meta.url);
const dir = await mkdtemp(join(tmpdir(), 'dragons-vsix-'));
try {
  await mkdir(join(dir, 'extension'));
  const files = ['package.json', 'extension.cjs', 'document.mjs', 'README.md'];
  for (const file of files) await copyFile(new URL(file, source), join(dir, 'extension', file));
  await copyFile(new URL('../LICENSE', import.meta.url), join(dir, 'extension', 'LICENSE.txt'));
  const meta = JSON.parse(await readFile(join(dir, 'extension/package.json'), 'utf8'));
  const xml = v => String(v).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  await writeFile(join(dir, 'extension.vsixmanifest'), `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011"><Metadata>
<Identity Language="en-US" Id="${xml(meta.name)}" Version="${xml(meta.version)}" Publisher="${xml(meta.publisher)}"/><DisplayName>${xml(meta.displayName)}</DisplayName><Description>${xml(meta.description)}</Description>
<Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="${xml(meta.engines.vscode)}"/><Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui"/></Properties></Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>`);
  const types = { vsixmanifest: 'text/xml', json: 'application/json', cjs: 'application/javascript', mjs: 'application/javascript', md: 'text/markdown', txt: 'text/plain' };
  await writeFile(join(dir, '[Content_Types].xml'), `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${Object.entries(types).map(([ext, mime]) => `<Default Extension="${ext}" ContentType="${mime}"/>`).join('')}</Types>`);
  const archive = join(dir, 'selection.zip');
  execFileSync('/usr/bin/zip', ['-q', '-X', archive, '[Content_Types].xml', 'extension.vsixmanifest', ...[...files, 'LICENSE.txt'].map(name => `extension/${name}`)], { cwd: dir });
  execFileSync('/usr/bin/unzip', ['-tqq', archive]);
  await copyFile(archive, out, (await import('node:fs')).constants.COPYFILE_EXCL);
} finally { await rm(dir, { recursive: true, force: true }); }
