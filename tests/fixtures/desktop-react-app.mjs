import { app } from 'electron';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { openDesktop } from '../../desktop/main.mjs';
import { createDragonsRuntime } from '../../dist/runtime.js';
import { createProviderRegistry } from '../../dist/provider/registry.js';
import { createSessionStore } from '../../dist/session-store.js';
import { AgentRunCancelledError } from '../../dist/agent.js';
import { createAttachmentTool } from '../../dist/artifacts.js';

// Test runner supplies a fresh directory; never load a real profile or credentials.
async function main() {
const root = process.env.DRAGONS_FRONTEND_FIXTURE;
if (!root || !isAbsolute(root)) throw new Error('Isolated fixture directory required.');
await mkdir(join(root, 'electron'), { recursive: true });
await writeFile(join(root, 'notes.md'), '# Local fixture notes\nBounded preview acceptance.\n');
app.setPath('userData', join(root, 'electron'));
await app.whenReady();
const providers = createProviderRegistry([{
  id: 'fixture', label: 'Frontend fixture', defaultModel: 'local-test', credentialRequirement: 'none',
  capabilities: { streaming: true, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
  createModel: () => ({ async respond(request, delta) {
    if (request.task === 'wait') await new Promise((_resolve, reject) => {
      const abort = () => reject(new AgentRunCancelledError());
      if (request.signal?.aborted) abort();
      else request.signal?.addEventListener('abort', abort, { once: true });
    });
    if (request.task === 'write' && !request.toolOutputs.length) {
      return { responseId: 'write', text: '', toolCalls: [{ callId: 'fixture-write', name: 'fixture_write', arguments: '{}' }] };
    }
    if (request.task === 'attach' && !request.toolOutputs.length) {
      return { responseId: 'attach', text: '', toolCalls: [{ callId: 'fixture-attach', name: 'attach_file', arguments: JSON.stringify({ path: 'notes.md' }) }] };
    }
    const text = request.task === 'resume-check' ? (request.conversationResponseId ? 'RESUME OK' : 'NO CONTINUATION')
      : 'Fixture response <img src=x onerror="window.executed=true">';
    delta?.(text);
    return { responseId: 'done', text, textWasStreamed: true, toolCalls: [] };
  } }),
}]);
const runtime = await createDragonsRuntime({
  workingDirectory: root, providerRegistry: providers,
  sessionStore: createSessionStore(join(root, 'sessions'), { providerIds: providers.ids() }),
  memoryDirectory: join(root, 'memory'), skillsDirectory: join(root, 'skills'),
  tools: [createAttachmentTool(root), { name: 'fixture_write', description: 'Write isolated test sentinel', operation: 'WRITE',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => { await writeFile(join(root, 'approved.txt'), 'approved'); return { ok: true, output: 'written' }; },
  }],
});
const desktop = await openDesktop(runtime);
app.on('window-all-closed', () => { void desktop.close().finally(() => app.quit()); });
}
// Do not block Electron's ready event with top-level await during ESM startup.
void main().catch((error) => { console.error(error); app.exit(1); });
