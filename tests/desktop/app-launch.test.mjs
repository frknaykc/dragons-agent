import test from 'node:test';
import assert from 'node:assert/strict';
import { createMacAppLauncher, createAppLaunchTools, isInstalledAppPath } from '../../dist/desktop/app-launch.js';

const workspace = '/private/fixture/My Project';
const code = '/Applications/Visual Studio Code.app';
function fixture() {
  const calls = [];
  const tools = createAppLaunchTools(createMacAppLauncher(workspace, async (command, args, signal) => {
    assert.ok(!signal.aborted); calls.push([command, args]);
  }));
  return { calls, tool: name => tools.find(tool => tool.name === name) };
}

test('picker accepts only direct installed bundles and dispatches nothing on a rejected selection', async () => {
  for (const path of ['/System/Applications/Calculator.app', '/Applications/Third Party.app', '/System/Applications/Utilities/Terminal.app']) assert.ok(isInstalledAppPath(path));
  for (const selected of [undefined, '/tmp/Other.app', '/Applications/../tmp/Other.app', '/Applications/Bad.app/nested.app', '/Applications/Hidden\n.app']) {
    const calls = [];
    const launch = createMacAppLauncher(workspace, async (...args) => { calls.push(args); }, async () => selected);
    await assert.rejects(launch('open_app_from_picker', new AbortController().signal));
    assert.equal(calls.length, 0);
  }
});

test('launch only fixed apps; only Code gets the host workspace as one argument', async () => {
  const { calls, tool } = fixture();
  for (const [name, app] of [['open_calculator', 'Calculator'], ['open_textedit', 'TextEdit']]) {
    assert.equal(tool(name).operation, 'EXECUTE'); assert.equal(tool(name).approvalMode, 'per_call');
    assert.ok((await tool(name).execute({})).ok);
    assert.deepEqual(calls.pop(), ['/usr/bin/open', ['-a', `/System/Applications/${app}.app`]]);
  }
  assert.ok((await tool('open_workspace_in_vscode').execute({})).ok);
  assert.equal(calls[0][0], '/usr/bin/codesign'); assert.equal(calls[0][1].at(-1), code);
  assert.deepEqual(calls[1], ['/usr/bin/open', ['-a', code, workspace]]);
});

test('injected arguments, cancellation and failed app verification never dispatch an open', async () => {
  const { calls, tool } = fixture();
  for (const args of [null, [], { path: '/elsewhere' }, { args: ['--args'] }, 'TextEdit']) {
    assert.equal((await tool('open_textedit').execute(args)).ok, false);
  }
  assert.equal((await tool('open_textedit').execute({}, { signal: AbortSignal.abort() })).ok, false);
  assert.equal(calls.length, 0);
  for (const stop of ['failure', 'cancel']) {
    const controller = new AbortController();
    const tools = createAppLaunchTools(createMacAppLauncher(workspace, async command => {
      calls.push(command);
      if (stop === 'failure') throw new Error('/private/fixture');
      controller.abort();
    }));
    const result = await tools.find(t => t.name === 'open_workspace_in_vscode').execute({}, { signal: controller.signal });
    assert.equal(result.ok, false); assert.doesNotMatch(result.output, /private/);
    assert.deepEqual(calls.splice(0), ['/usr/bin/codesign']);
  }
});
