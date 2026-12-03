import assert from 'node:assert/strict';
import { readFile, mkdtemp, realpath, rm } from 'node:fs/promises';
import { Session } from 'node:inspector';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCodexAgentModel } from '../../dist/provider/codex.js';
import { createNativeCodexCredentialStore } from '../../dist/provider/credential-store.js';
import { DesktopBridge } from '../../dist/desktop/bridge.js';
import { createDragonsRuntime } from '../../dist/runtime.js';
import { createProviderRegistry } from '../../dist/provider/registry.js';
import { createSessionStore } from '../../dist/session-store.js';
import { createMemoryStore } from '../../dist/memory.js';
import { packagedChatGPTTaskDiagnostics } from '../acceptance/packaged-chatgpt-task-diagnostics.mjs';

const names = ['desktop/bridge', 'runtime', 'agent', 'provider/codex', 'provider/credential-store'];
const sources = Object.fromEntries(await Promise.all(names.map(async name => [name,
  await readFile(new URL(`../../dist/${name}.js`, import.meta.url), 'utf8')])));
const diagnostic = packagedChatGPTTaskDiagnostics(sources);
const privateMarker = 'SYNTHETIC_PRIVATE_TASK_DATA';
const credentials = { accessToken: privateMarker, accountId: privateMarker };
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
const request = signal => ({ task: privateMarker, tools: [], toolOutputs: [], signal });
const sse = events => new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''),
  { headers: { 'content-type': 'text/event-stream' } });
const final = () => sse([{ type: 'response.output_text.delta', delta: privateMarker },
  { type: 'response.completed', response: { id: 'synthetic-response' } }]);
const model = (options = {}) => createCodexAgentModel({ model: 'gpt-6-astra',
  credentials: { async getValidCredentials() { return credentials; } }, fetchImpl: async () => final(), ...options });

// Real V8 conditional breakpoints against compiled production modules, not manually
// invoked conditions. No Electron, native credential calls or remote requests.
test('task stage observations traverse real compiled code with synthetic transports', { timeout: 20_000 }, async t => {
  const session = new Session();
  session.connect();
  const post = (method, params = {}) => new Promise((resolve, reject) => {
    session.post(method, params, (error, value) => error ? reject(error) : resolve(value));
  });
  const originalFetch = globalThis.fetch;
  let accidentalNetwork = 0;
  globalThis.fetch = async () => { accidentalNetwork++; throw new Error('UNEXPECTED_NETWORK'); };
  t.after(() => {
    session.disconnect();
    globalThis.fetch = originalFetch;
    delete globalThis.__dragonsChatGPTTaskDiagnostic;
    assert.equal(accidentalNetwork, 0);
  });
  await post('Debugger.enable');
  for (const breakpoint of diagnostic.breakpoints) {
    const installed = await post('Debugger.setBreakpointByUrl', breakpoint);
    assert.ok(installed.locations.length > 0, 'compiled seam must resolve');
  }
  const snapshot = async () => {
    const result = await post('Runtime.evaluate', { expression: diagnostic.snapshot, returnByValue: true });
    assert.equal(result.exceptionDetails, undefined);
    const state = result.result.value;
    assert.ok(Object.values(state).every(value => typeof value === 'boolean' ||
      (Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000)));
    assert.equal(JSON.stringify(state).includes(privateMarker), false);
    assert.equal(state.observationErrors, 0);
    return state;
  };
  const reset = () => { delete globalThis.__dragonsChatGPTTaskDiagnostic; };

  await t.test('native reads are counted without replacing entry methods or constructing real Keychain entries', async () => {
    reset();
    const gate = deferred();
    const getPassword = () => gate.promise;
    const entry = { getPassword };
    const store = createNativeCodexCredentialStore({ entry });
    const pending = store.load();
    const before = await snapshot();
    assert.equal(before.nativeStarted, 1);
    assert.equal(before.nativeCompleted, 0);
    assert.equal(before.providerStarted, 0);
    gate.resolve(undefined);
    assert.equal(await pending, undefined);
    assert.equal((await snapshot()).nativeCompleted, 1);
    assert.equal(entry.getPassword, getPassword);
    const rejected = createNativeCodexCredentialStore({ entry: { async getPassword() { throw new Error(privateMarker); } } });
    await assert.rejects(rejected.load());
    assert.equal((await snapshot()).nativeRejected, 1);
  });

  await t.test('reasoning discovery can wait after credential readiness but before inference transport', async () => {
    reset();
    const gate = deferred();
    const m = model({ reasoning: 'low', discoverModels: () => gate.promise });
    const pending = m.respond(request());
    await new Promise(resolve => setImmediate(resolve));
    const before = await snapshot();
    assert.equal(before.credentialsReady, 1);
    assert.equal(before.reasoningStarted, 1);
    assert.equal(before.reasoningReady, 0);
    assert.equal(before.httpStarted, 0);
    gate.resolve({ source: 'stale' });
    await assert.rejects(pending);
    assert.equal((await snapshot()).reasoningReady, 1);
  });

  await t.test('pending credentials do not look like a sent HTTP request', async () => {
    reset();
    const gate = deferred();
    const m = model({ credentials: { getValidCredentials: () => gate.promise } });
    const pending = m.respond(request());
    const before = await snapshot();
    assert.equal(before.providerStarted, 1);
    assert.equal(before.credentialsStarted, 1);
    assert.equal(before.credentialsReady, 0);
    assert.equal(before.httpStarted, 0);
    gate.resolve(credentials);
    await pending;
    const after = await snapshot();
    assert.equal(after.credentialsReady, 1);
    assert.equal(after.providerResponseReady, 1);
    assert.equal(after.sseCompleted, 1);
  });

  await t.test('pending transport is distinct from response headers and a pending stream', async () => {
    reset();
    const headers = deferred();
    let stream;
    const body = new ReadableStream({ start(controller) { stream = controller; } });
    const m = model({ fetchImpl: () => headers.promise });
    const pending = m.respond(request());
    await new Promise(resolve => setImmediate(resolve));
    let state = await snapshot();
    assert.equal(state.httpStarted, 1);
    assert.equal(state.httpHeaders, 0);
    headers.resolve(new Response(body));
    await new Promise(resolve => setImmediate(resolve));
    state = await snapshot();
    assert.equal(state.httpHeaders, 1);
    assert.equal(state.lastHttpStatus, 200);
    assert.equal(state.streamStarted, 1);
    assert.equal(state.streamReads, 1);
    assert.equal(state.streamReadCompleted, 0);
    stream.enqueue(new TextEncoder().encode('data: {"type":"response.completed","response":{"id":"synthetic"}}\n\n'));
    stream.close();
    await pending;
    state = await snapshot();
    assert.equal(state.sseEvents, 1);
    assert.equal(state.sseCompleted, 1);
    assert.equal(state.streamReads, state.streamReadCompleted);
  });

  await t.test('credential rejection is observed without exporting the error', async () => {
    reset();
    const m = model({ credentials: { async getValidCredentials() { throw new Error(privateMarker); } } });
    await assert.rejects(m.respond(request()));
    const state = await snapshot();
    assert.equal(state.credentialsReady, 0);
    assert.equal(state.httpStarted, 0);
    assert.equal(state.providerRejected, 1);
  });

  await t.test('HTTP rejection and malformed SSE are distinct bounded observations', async () => {
    reset();
    await assert.rejects(model({ fetchImpl: async () => new Response(privateMarker, { status: 401 }) }).respond(request()));
    let state = await snapshot();
    assert.equal(state.lastHttpStatus, 401);
    assert.equal(state.errorBodyStarted, 1);
    assert.equal(state.streamStarted, 0);
    assert.equal(state.providerRejected, 1);
    reset();
    await assert.rejects(model({ fetchImpl: async () => new Response(`data: ${privateMarker}\n\n`) }).respond(request()));
    state = await snapshot();
    assert.equal(state.streamReadCompleted, 1);
    assert.equal(state.sseEvents, 0);
    assert.equal(state.providerRejected, 1);
  });

  await t.test('cancellation preserves abort behavior and does not claim completion', async () => {
    reset();
    const controller = new AbortController();
    const m = model({ fetchImpl: async () => new Response(new ReadableStream()) });
    const pending = m.respond(request(controller.signal));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal((await snapshot()).streamStarted, 1);
    controller.abort();
    await assert.rejects(pending);
    const state = await snapshot();
    assert.equal(state.providerAborted, 1);
    assert.equal(state.providerResponseReady, 0);
  });

  await t.test('real Desktop bridge/runtime admission, tool execution and continuation', async () => {
    reset();
    const root = await realpath(await mkdtemp(join(tmpdir(), 'dragons-task-trace-test-')));
    const admission = deferred();
    let attempts = 0;
    let failTransport = false;
    const registry = createProviderRegistry([{
      id: 'fixture', label: 'Fixture', defaultModel: 'fixture', credentialRequirement: 'none',
      capabilities: { streaming: true, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
      createModel: () => model({ fetchImpl: async () => failTransport ? new Response(privateMarker, { status: 401 }) : ++attempts === 1 ? sse([
        { type: 'response.output_item.done', item: { type: 'function_call', status: 'completed', call_id: 'synthetic-call', name: 'fixture_read', arguments: '{}' } },
        { type: 'response.completed', response: { id: 'synthetic-tool-response' } },
      ]) : final() }),
    }]);
    const store = createSessionStore(join(root, 'sessions'), { providerIds: registry.ids() });
    const acquire = store.acquireExecution.bind(store);
    store.acquireExecution = async (...args) => { await admission.promise; return acquire(...args); };
    const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: registry,
      sessionStore: store, memoryStore: createMemoryStore(join(root, 'memory')), skillsDirectory: join(root, 'skills'),
      tools: [{ name: 'fixture_read', description: 'Synthetic READ', operation: 'READ',
        inputSchema: { type: 'object', properties: {} }, async execute() { return { ok: true, output: privateMarker }; } }],
    });
    let complete = deferred();
    const bridge = new DesktopBridge(runtime, event => {
      if (['run_completed', 'run_failed', 'run_cancelled'].includes(event.type)) complete.resolve(event.type);
    });
    try {
      assert.equal((await bridge.request({ type: 'create', provider: 'fixture', model: 'fixture' })).ok, true);
      const sending = bridge.request({ type: 'send', content: 'Synthetic fixture task' });
      await new Promise(resolve => setImmediate(resolve));
      const waiting = await snapshot();
      assert.equal(waiting.hostSend, 1);
      assert.equal(waiting.runtimeAdmission, 1);
      assert.equal(waiting.runStarted, 0);
      assert.equal(waiting.providerStarted, 0);
      admission.resolve();
      assert.equal((await sending).ok, true);
      assert.equal(await complete.promise, 'run_completed');
      const state = await snapshot();
      for (const field of ['runStarted', 'runtimePreparing', 'runtimeContextReady', 'agentEntered', 'runCompleted', 'toolStarted', 'toolCompleted', 'sseTools']) assert.equal(state[field], 1, field);
      assert.equal(state.agentTurns, 2);
      assert.equal(state.providerStarted, 2);
      assert.equal(state.providerResponseReady, 2);
      assert.equal(state.runFailed, 0);
      assert.equal(attempts, 2);
      reset();
      complete = deferred();
      failTransport = true;
      assert.equal((await bridge.request({ type: 'create', provider: 'fixture', model: 'fixture' })).ok, true);
      assert.equal((await bridge.request({ type: 'send', content: 'Synthetic failure task' })).ok, true);
      assert.equal(await complete.promise, 'run_failed');
      const failed = await snapshot();
      assert.equal(failed.hostSend, 1);
      assert.equal(failed.runFailed, 1);
      assert.equal(failed.runCompleted, 0);
      assert.equal(failed.providerRejected, 1);
    } finally {
      admission.resolve();
      await bridge.close();
      await runtime.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });

  await t.test('snapshot projects only bounded counters, never arbitrary state fields', async () => {
    reset();
    const unobserved = await post('Runtime.evaluate', { expression: diagnostic.snapshot, returnByValue: true });
    assert.deepEqual(unobserved.result.value, { observed: false });
    await model().respond(request());
    globalThis.__dragonsChatGPTTaskDiagnostic.unexpected = privateMarker;
    const state = await snapshot();
    assert.equal(Object.hasOwn(state, 'unexpected'), false);
    globalThis.__dragonsChatGPTTaskDiagnostic.httpStarted = privateMarker;
    const corrupt = await post('Runtime.evaluate', { expression: diagnostic.snapshot, returnByValue: true });
    assert.deepEqual(corrupt.result.value, { observed: false });
  });
});

test('task diagnostic source seams are mandatory, unique, and credential-free', () => {
  for (const name of names) {
    for (const invalid of ['', undefined, sources[name] + '\n' + sources[name]]) {
      assert.throws(() => packagedChatGPTTaskDiagnostics({ ...sources, [name]: invalid }), /seam unavailable/);
    }
  }
  const moved = { ...sources, 'provider/codex': sources['provider/codex'].replace('fetchImpl(`${baseUrl}/responses`', 'changedTransport(`${baseUrl}/responses`') };
  assert.notEqual(moved['provider/codex'], sources['provider/codex']);
  assert.throws(() => packagedChatGPTTaskDiagnostics(moved), /seam unavailable/);
  assert.ok(diagnostic.breakpoints.every(point => !/accessToken|refreshToken|accountId|\.message|\.stack/.test(point.condition)));
});
