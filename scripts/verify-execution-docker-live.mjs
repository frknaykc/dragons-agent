// Opt-in: requires a running local daemon and a trusted, already-pulled digest.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runAgent } from '../dist/agent.js';
import { parseExecutionConfig } from '../dist/config.js';
import { createConfiguredExecutionBackend } from '../dist/execution-backend-factory.js';
import { createCodingTools } from '../dist/tools.js';

const config = parseExecutionConfig({ type: 'docker', image: process.argv[2] });
const root = await realpath(await mkdtemp(join(tmpdir(), 'dragons-execution-')));
const inspect = (...args) => execFileSync('docker', ['--host', 'unix:///var/run/docker.sock', ...args],
  { env: { PATH: process.env.PATH, HOME: '/' }, encoding: 'utf8', timeout: 5000, maxBuffer: 8192 }).trim();
try {
  const backend = await createConfiguredExecutionBackend(config, root);
  const tools = await createCodingTools(root, { executionBackend: backend, shellTimeoutMilliseconds: 10000 });
  process.env.DRAGONS_EXECUTION_ACCEPTANCE_CANARY = 'fixture';
  for (const approved of [false, true]) {
    let turns = 0, approvals = 0;
    const model = { async respond({ toolOutputs }) {
      if (++turns === 1) return { responseId: 'first', text: '', toolCalls: [{ callId: 'shell-1', name: 'shell', arguments: JSON.stringify({ command:
        'test "$PWD" = /workspace && test -z "${DRAGONS_EXECUTION_ACCEPTANCE_CANARY+x}" && test ! -e /var/run/docker.sock && printf OK > proof && printf READY' }) }] };
      assert.deepEqual(toolOutputs, [{ callId: 'shell-1', output: approved ? 'READY' : 'Authorization denied for shell.' }]);
      return { responseId: 'second', text: 'Done.', toolCalls: [] };
    } };
    await runAgent({ task: 'Workspace acceptance check.', model, tools, authorize: () => { approvals++; return approved; } });
    assert.equal(turns, 2); assert.equal(approvals, 1);
    if (approved) assert.equal(await readFile(join(root, 'proof'), 'utf8'), 'OK');
    else assert.deepEqual(await readdir(root), []);
  }
  for (const mode of ['abort', 'timeout']) {
    const controller = new AbortController();
    const timeoutMilliseconds = mode === 'abort' ? 20000 : 6000;
    let timedOut = 0;
    const pending = backend.execute({ workingDirectory: root, command: `hostname > ${mode}.tmp && mv ${mode}.tmp ${mode} && exec sleep 45`,
      timeoutMilliseconds, maxOutputBytes: 256, signal: controller.signal, onTimeout: () => { timedOut++; } });
    try {
      let id;
      for (let i = 0; i < 80 && !id; i++) {
        try { id = (await readFile(join(root, mode), 'utf8')).trim(); }
        catch (error) { if (error.code !== 'ENOENT') throw error; await delay(50); }
      }
      assert.match(id ?? '', /^[a-f0-9]{12}$/);
      const policy = inspect('inspect', '--format', '{{.Name}} {{.HostConfig.NetworkMode}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.Memory}} {{.HostConfig.NanoCpus}} {{.HostConfig.PidsLimit}} {{json .HostConfig.CapDrop}} {{json .HostConfig.SecurityOpt}}', id);
      assert.match(policy, /^\/dragons-exec-[a-f0-9-]+ none true 536870912 1000000000 64 \["(?:CAP_)?ALL"\] \["no-new-privileges(?:=true)?"\]$/);
      const binds = JSON.parse(inspect('inspect', '--format', '{{json .Mounts}}', id)).filter((m) => m.Type === 'bind');
      assert.deepEqual(binds.map((m) => [m.Destination, m.RW]), [['/workspace', true]]);
      if (mode === 'abort') controller.abort();
      const result = await pending;
      assert.deepEqual(result, { ok: false, output: mode === 'abort' ? 'Command cancelled.' : `Command timed out after ${timeoutMilliseconds}ms.` });
      assert.equal(timedOut, mode === 'abort' ? 0 : 1);
      assert.equal(inspect('ps', '-aq', '--filter', `id=${id}`), '');
    } finally { controller.abort(); await pending; }
  }
  if (process.platform === 'darwin') await assert.rejects(createConfiguredExecutionBackend({ type: 'singularity', engine: 'apptainer', image: '/unused.sif' }, root), /requires Linux/);
  console.log('EXECUTION_DOCKER_LIVE_PASS approval/denial, scoped mount, isolated env/network, resource policy, abort/timeout cleanup');
} finally { await rm(root, { recursive: true, force: true }); }
