import { chmod } from 'node:fs/promises';

// tsc recreates the bin after clean without execute bits. Restore them on every
// build so existing npm/pnpm links remain runnable without reinstalling.
if (process.platform !== 'win32') {
  await chmod(new URL('../dist/cli.js', import.meta.url), 0o755);
}
