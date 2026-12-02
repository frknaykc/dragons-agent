import { realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { DesktopBridge } from '../../dist/desktop/bridge.js';

// Test-only wrapper, never shipped. No production catalog, digest, factory, IPC
// validator or preload is altered. The ordinary real-host fixture still owns
// startup, isolated paths, sandbox and draining cleanup.
const supplied = process.env.DRAGONS_REAL_HOST_ROOT;
if (!supplied || !isAbsolute(supplied)) throw Error('Isolated boundary root required');
const root = await realpath(supplied);
if (process.env.HOME !== join(root, 'home') || process.env.USERPROFILE !== join(root, 'home')
  || process.env.TMPDIR !== join(root, 'tmp')) throw Error('Boundary fixture requires isolated HOME and TMPDIR');

// These tests have no successful model turn. A tripwire proves corrupt admission
// fails before any provider request rather than merely failing to connect.
globalThis.fixturePluginFetches = 0;
globalThis.fetch = () => { globalThis.fixturePluginFetches++; throw Error('No provider/network permitted in boundary fixture'); };

if (process.env.DRAGONS_PLUGIN_PROTOCOL_FIXTURE === '1') {
  // Explicit renderer protocol injection, NOT reviewed-catalog composition.
  // Only a successful read-only show result is transformed after real host
  // validation. Renderer result validation remains active. Never enable/mutate.
  const original = DesktopBridge.prototype.request;
  DesktopBridge.prototype.request = async function (input) {
    if (input?.type !== 'plugins') return original.call(this, input);
    const command = JSON.parse(input.content);
    if (!['list', 'show'].includes(command.action)) throw Error('Protocol fixture prohibits plugin mutations');
    const reply = await original.call(this, input);
    if (reply.ok && reply.value.action === 'show' && reply.value.entry.ui.state === 'visible') {
      const result = structuredClone(reply);
      const contribution = result.value.entry.ui.contribution;
      const hostile = '<img src="https://invalid.example/plugin-probe" onerror="globalThis.pluginExecuted=true"><script>globalThis.pluginExecuted=true</script><a href="javascript:alert(1)">link</a><style>body{display:none}</style>';
      contribution.panels = [{ id: 'side', slot: 'sidebar', title: 'Hostile sidebar', body: hostile }, { id: 'detail', slot: 'details', title: 'Hostile details', body: hostile }];
      contribution.slots = [{ id: 'header', slot: 'header', text: hostile }, { id: 'status', slot: 'status', text: hostile }];
      contribution.layout = { state: 'unsupported', reason: 'SPLIT_NOT_SUPPORTED' };
      return result;
    }
    return reply;
  };
}
await import('./desktop-real-host-app.mjs');
