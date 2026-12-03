import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { main } from '../../dist/cli.js';
import { saveDragonsConfig } from '../../dist/config.js';
import { createDesktopRuntime } from '../../dist/desktop/host.js';
import { createDragonsProfileStore } from '../../dist/profiles.js';

test('CLI, local TUI and Desktop reject an unavailable profile backend without local shell fallback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dragons-execution-profile-'));
  const configPath = join(root, 'config.json');
  const profileName = `probe-${randomUUID()}`;
  const workspace = join(root, 'workspace');
  const terminal = Object.assign(new PassThrough(), { isTTY: true });
  const oldPath = process.env.PATH, oldRemote = process.env.DRAGONS_RUNTIME_URL;
  try {
    await mkdir(workspace);
    const store = createDragonsProfileStore({ configPath });
    await store.create(profileName);
    const profile = await store.select(profileName);
    await saveDragonsConfig({ provider: 'local', execution: { type: 'ssh', host: 'fixture', remoteWorkspace: '/work' } }, profile.configPath);
    process.env.PATH = workspace;
    delete process.env.DRAGONS_RUNTIME_URL;
    const expected = /Configured execution runtime ssh(?:\.exe)? is not installed outside the workspace/;
    const options = { configPath, workingDirectory: workspace, input: terminal, tuiOutput: terminal,
      model: { respond: () => assert.fail('Backend selection must precede model invocation') }, write() {} };
    await assert.rejects(main(['Test'], options), expected);
    // TUI intentionally sanitizes boot errors instead of disclosing host details.
    await assert.rejects(main(['--tui'], options), /^Error: Unable to open TUI\./);
    await assert.rejects(createDesktopRuntime(workspace, { configPath, profileName }), expected);
  } finally {
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
    if (oldRemote === undefined) delete process.env.DRAGONS_RUNTIME_URL; else process.env.DRAGONS_RUNTIME_URL = oldRemote;
    terminal.destroy();
    await rm(root, { recursive: true, force: true });
  }
});
