import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DesktopBridge } from '../../dist/desktop/bridge.js';
import { createDragonsRuntime } from '../../dist/runtime.js';
import { createProviderRegistry } from '../../dist/provider/registry.js';
import { createSessionStore } from '../../dist/session-store.js';

for (const local of [true, false]) test(`app launch requires foreground chat authority and fresh approvals (local=${local})`, { timeout: 10000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'dragons-app-launch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const name = 'open_textedit', requests = [], launches = [], prompts = [];
  const registry = createProviderRegistry([{ id: 'fixture', label: 'Fixture', defaultModel: 'fixture', credentialRequirement: 'none',
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ async respond(request) {
      requests.push(request.tools.some(tool => tool.name === name));
      return { responseId: 'fixture', text: 'fixture', toolCalls: request.toolOutputs.length ? [] : [1, 2].map(i => ({ callId: `open-${i}`, name, arguments: '{}' })) };
    } }),
  }]);
  const runtime = await createDragonsRuntime({ workingDirectory: root, tools: [], providerRegistry: registry,
    sessionStore: createSessionStore(join(root, 'sessions'), { providerIds: registry.ids() }), memoryDirectory: join(root, 'memory'), skillsDirectory: join(root, 'skills') });
  let done;
  const bridge = new DesktopBridge(runtime, event => {
    if (event.type === 'approval_requested') {
      prompts.push([event.toolName, event.operation, launches.length]);
      void bridge.request({ type: 'approve', runId: event.runId, sessionId: event.sessionId, approvalId: event.approvalId,
        decision: prompts.length === 1 ? 'deny' : 'allow_once' });
    }
    if (['run_completed', 'run_failed', 'run_cancelled'].includes(event.type)) done(event.type);
  }, local ? { appLauncher: async action => { launches.push(action); }, close: async () => {} } : undefined);
  t.after(() => bridge.close());
  assert.ok((await bridge.request({ type: 'create', provider: 'fixture' })).ok);
  for (const options of [{ mode: 'plan' }, { tools: 'read' }, { tools: 'none' }, {}]) {
    requests.length = 0;
    const completion = new Promise(resolve => { done = resolve; });
    assert.ok((await bridge.request({ type: 'send', content: 'Open TextEdit', ...options })).ok);
    assert.equal(await completion, 'run_completed');
    const enabled = local && !Object.keys(options).length;
    assert.equal(requests[0], enabled);
    assert.deepEqual(launches, enabled ? [name] : []);
    assert.deepEqual(prompts, enabled ? [[name, 'EXECUTE', 0], [name, 'EXECUTE', 0]] : []);
  }
});
