import { app } from 'electron';
import { execFile } from 'node:child_process';
import { access, mkdir, open, realpath, symlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { openDesktop } from '../../desktop/main.mjs';
import { saveDragonsConfig } from '../../dist/config.js';
import { createDesktopRuntime } from '../../dist/desktop/host.js';
import { createDragonsProfileStore } from '../../dist/profiles.js';
import { DesktopBridge } from '../../dist/desktop/bridge.js';

// A real host composition, not replacement controls, tools, runtime or IPC handlers.
// The runner owns the fresh root and the credential-free provider fixture.
// The chat-only mode observes serialized Local-adapter requests without opening a socket.
function chatFixtureFetch(endpoint) {
  const requests = globalThis.fixtureChatRequests = [];
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.url !== `${endpoint}/chat/completions` || request.method !== 'POST' || request.headers.has('authorization')) {
      throw new Error('Unexpected chat fixture request.');
    }
    const body = await request.text();
    if (requests.length >= 8 || Buffer.byteLength(body) > 2 * 1024 * 1024) throw new Error('Chat fixture capture limit exceeded.');
    requests.push(JSON.parse(body));
    const content = requests.length === 2
      ? '## Violet tunnel\n\n- Inspect `fixture.ts` before running the example.\n\n```ts\nconst tunnel = "violet";\n```'
      : `Fixture assistant reply ${requests.length}.`;
    const chunk = { id: `fixture-reply-${requests.length}`, choices: [{ index: 0, delta: { content }, finish_reason: 'stop' }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  };
}

async function main() {
  const suppliedRoot = process.env.DRAGONS_REAL_HOST_ROOT;
  const profileName = process.env.DRAGONS_REAL_HOST_PROFILE;
  const endpoint = process.env.DRAGONS_REAL_HOST_ENDPOINT;
  if (!suppliedRoot || !isAbsolute(suppliedRoot) || !/^e2e-[a-f0-9-]{36}$/.test(profileName ?? '')
    || !/^http:\/\/127\.0\.0\.1:[0-9]+\/v1$/.test(endpoint ?? '')) {
    throw new Error('Fresh isolated root, unique profile and literal-loopback endpoint required.');
  }
  const root = await realpath(suppliedRoot);
  if (process.env.HOME !== join(root, 'home') || process.env.USERPROFILE !== join(root, 'home')) {
    throw new Error('Fixture refuses non-isolated HOME/USERPROFILE.');
  }
  if (process.env.DRAGONS_REAL_HOST_TRACE === '1') {
    // Bounded command metadata only: never arguments, paths, session IDs or replies.
    const trace = globalThis.fixtureCommandTrace = [];
    let sequence = 0;
    const original = DesktopBridge.prototype.request;
    DesktopBridge.prototype.request = async function (input) {
      const id = ++sequence;
      const type = typeof input?.type === 'string' ? input.type : 'invalid';
      const record = (phase, code) => { if (trace.length < 1000) trace.push({ id, type, phase, ...(code ? { code } : {}) }); };
      record('start');
      try {
        const reply = await original.call(this, input);
        record('end', reply.ok ? 'OK' : reply.error.code);
        return reply;
      } catch (error) { record('throw'); throw error; }
    };
  }
  const workspace = join(root, 'workspace');
  const configPath = join(root, 'settings', 'config.json');
  const profiles = createDragonsProfileStore({ configPath });
  const initialized = await access(join(root, 'initialized')).then(() => true, () => false);
  const chatOnly = process.env.DRAGONS_REAL_HOST_CHAT_ONLY === '1';
  if (!initialized) await mkdir(workspace, { recursive: true });
  if (!initialized && !chatOnly) {
    const run = promisify(execFile);
    const git = (args) => run('git', args, { cwd: workspace, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } });
    await git(['init', '--quiet']);
    await writeFile(join(workspace, 'tracked.txt'), 'before review\n');
    await git(['add', '--', 'tracked.txt']);
    await git(['-c', 'user.name=Isolated Desktop Fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Fixture baseline']);
    await writeFile(join(workspace, 'tracked.txt'), 'after review\n');
    await writeFile(join(workspace, 'notes.md'), '# Real host notes\nBounded context acceptance.\n');
    await writeFile(join(workspace, 'hostile.md'), '# Inert markup\n<img src="https://invalid.example/probe" onerror="globalThis.previewExecuted=true">\n');
    await writeFile(join(workspace, 'bounded.md'), 'bounded-prefix\n' + 'x'.repeat(4096) + '\nNOT_IN_PREVIEW\n');
    await writeFile(join(workspace, '.env'), 'FIXTURE_PRIVATE_VALUE=must-not-cross-ipc\n');
    await writeFile(join(root, 'outside.txt'), 'OUTSIDE_SENTINEL_MUST_NOT_LEAK\n');
    await symlink(join(root, 'outside.txt'), join(workspace, 'outside-link.txt'));
    await writeFile(join(workspace, 'binary.txt'), Buffer.from([0, 1, 2, 3]));
    const oversized = await open(join(workspace, 'oversized.txt'), 'w');
    try { await oversized.truncate(16 * 1024 * 1024 + 1); } finally { await oversized.close(); }
  }
  if (!initialized) {
    const profile = await profiles.create(profileName);
    await saveDragonsConfig({ provider: 'local', model: 'fixture-before', localEndpoint: endpoint }, profile.configPath);
    await writeFile(join(root, 'initialized'), 'ready\n');
  }

  // Non-chat cases retain the actual loopback transport; no mode allows remote
  // discovery/auth/network. Renderer egress is blocked separately by openDesktop.
  const realFetch = globalThis.fetch;
  globalThis.fetch = chatOnly ? chatFixtureFetch(endpoint) : (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.origin !== new URL(endpoint).origin) throw new Error('Non-fixture network request forbidden.');
    return realFetch(input, init);
  };
  await mkdir(join(root, 'electron'), { recursive: true });
  app.setPath('userData', join(root, 'electron'));
  app.setPath('logs', join(root, 'electron', 'logs'));
  let desktop;
  let quitting = false;
  let cleaned = false;
  let pendingRuntime;
  app.on('before-quit', (event) => {
    if (cleaned) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    void (async () => {
      if (pendingRuntime) await pendingRuntime;
      await desktop?.close();
    })().finally(() => { cleaned = true; app.quit(); });
  });
  app.on('window-all-closed', () => app.quit());
  await app.whenReady();
  pendingRuntime = createDesktopRuntime(workspace, { configPath, profileName });
  const runtime = await pendingRuntime;
  await openDesktop(runtime, undefined, (owner) => { desktop = owner; }, undefined, workspace);
}

// Electron's ready event must not be held behind top-level await.
void main().catch((error) => { console.error(error); app.exit(1); });
