import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DesktopBridge } from '../../dist/desktop/bridge.js';
import { createMacTabRun } from '../../dist/desktop/mac-tab-chat.js';
import { MacChromeDriverError } from '../../dist/desktop/mac-chrome-driver.js';
import { createDragonsRuntime } from '../../dist/runtime.js';
import { createProviderRegistry } from '../../dist/provider/registry.js';
import { createSessionStore } from '../../dist/session-store.js';

const list = 'list_chrome_tabs', select = 'select_chrome_tab';
const site = 'https://example.org', url = site + '/not-for-the-provider';
const tab = { windowId: 1, tabId: 27, title: 'Fixture tab', url };
test('switch diagnostics disclose only fixed reasons, never a URL or raw error', async () => {
  const signal = new AbortController().signal;
  for (const [error, expected] of [[new MacChromeDriverError('switch_command_failed'), /guarded Chrome switch command failed/],
    [new MacChromeDriverError('switch_unverified'), /returned, but the active tab could not be verified/],
    [new Error(url), /access unavailable/]]) {
    const run = createMacTabRun({ origin: site, lifetime: signal, confirm: async () => true, driver: {
      list: async () => [tab], select: async () => { throw error; },
    } }, () => ({ provider: 'fixture', model: 'fixture' }), () => {});
    const [listTool, selectTool] = run.tools;
    const listed = await run.invoke(listTool, {}, signal);
    const result = await run.invoke(selectTool, { selection: JSON.parse(listed.output).tabs[0].selection }, signal);
    assert.equal(result.ok, false); assert.match(result.output, expected); assert.ok(!result.output.includes(url));
  }
});
for (const local of [false, true]) test(`native tab scopes require local enablement and fresh consent (local=${local})`, { timeout: 15000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dragons-native-chat-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let done, enabled, index = 0, expected = false;
  const observed = [], approvals = [], native = [];
  const calls = (name, args = {}) => [{ name, callId: String(++index), arguments: JSON.stringify(args) }];
  const registry = createProviderRegistry([{ id: 'fixture', label: 'Fixture', defaultModel: 'fixture', credentialRequirement: 'none',
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ async respond(req) {
      enabled = req.tools.some(t => t.name === list);
      assert.equal(enabled, expected);
      let actions = [];
      if (enabled) {
        const output = req.toolOutputs[0]?.output;
        if (!output) {
          assert.equal((await req.tools.find(t => t.name === list).execute({})).ok, false);
          actions = calls(list);
        } else if (output.includes('denied')) actions = calls(list);
        else {
          assert.ok(!output.includes('not-for-the-provider'));
          const data = JSON.parse(output); observed.push(data);
          if (data.tabs) actions = calls(select, { selection: data.tabs[0].selection });
        }
      }
      return { responseId: 'fixture', text: 'done', toolCalls: actions };
    } }),
  }]);
  const store = createSessionStore(join(dir, 'sessions'), { providerIds: registry.ids() });
  const runtime = await createDragonsRuntime({ workingDirectory: dir, tools: [], providerRegistry: registry, sessionStore: store,
    memoryDirectory: join(dir, 'memory'), skillsDirectory: join(dir, 'skills') });
  const controls = { close: async () => {}, macTabs: { driver: {
    list: async origin => { assert.equal(origin, site); native.push('list'); return [tab]; },
    select: async (origin, selected) => { assert.deepEqual(selected, tab); assert.equal(origin, site); native.push('switch'); return { ...tab, title: 'Observed after switch' }; },
  }, confirm: async info => { assert.deepEqual(info.recipient, { provider: 'fixture', model: 'fixture' }); native.push(info.action); return true; } } };
  const bridge = new DesktopBridge(runtime, event => {
    if (event.type === 'approval_requested') {
      approvals.push(event.toolName);
      void bridge.request({ type: 'approve', runId: event.runId, sessionId: event.sessionId, approvalId: event.approvalId,
        decision: approvals.length === 1 ? 'deny' : 'allow_once' });
    }
    if (['run_completed', 'run_failed', 'run_cancelled'].includes(event.type)) done(event.type);
  }, local ? controls : undefined);
  t.after(() => bridge.close());
  const created = await bridge.request({ type: 'create', provider: 'fixture' });
  assert.ok(created.ok);
  const send = async (options = {}) => {
    const ended = new Promise(resolve => { done = resolve; }); enabled = undefined;
    assert.ok((await bridge.request({ type: 'send', content: 'Which Chrome tabs are open?', ...options })).ok);
    assert.equal(await ended, 'run_completed'); assert.equal(enabled, expected);
  };
  await send();
  const slash = content => bridge.request({ type: 'slash', content });
  await slash('/browser tabs ' + site);
  for (const options of [{ mode: 'plan' }, { tools: 'read' }, { tools: 'none' }]) await send(options);
  expected = local; await send();
  assert.deepEqual(approvals, local ? [list, list, select] : []);
  assert.deepEqual(native, local ? ['list_titles', 'list', 'select_tab', 'switch'] : []);
  if (local) {
    assert.equal(observed[1].activeTitle, 'Observed after switch');
    const session = await store.load(created.value.id);
    assert.ok(!session.continuation);
    assert.ok(!JSON.stringify(session).includes('Fixture tab'));
  }
  await slash('/browser tabs off'); expected = false; await send();
});
