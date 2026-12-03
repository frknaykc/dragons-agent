import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { createCodexCredentialManager } from '../../dist/provider/codex-auth.js';
import { createNativeCodexCredentialStore } from '../../dist/provider/credential-store.js';
import { packagedChatGPTDiagnostics, packagedCredentialPreflightSettled, packagedDiagnosticFailureClass, packagedChatGPTRendererSnapshot } from '../acceptance/packaged-chatgpt-diagnostics.mjs';

const authSource = await readFile(new URL('../../dist/provider/codex-auth.js', import.meta.url), 'utf8');
const storeSource = await readFile(new URL('../../dist/provider/credential-store.js', import.meta.url), 'utf8');
const discoverySource = await readFile(new URL('../../dist/provider/codex-models.js', import.meta.url), 'utf8');
const fixture = packagedChatGPTDiagnostics({ authSource, storeSource, discoverySource });
const tick = () => new Promise(resolve => setImmediate(resolve));
const privateMarker = 'SYNTHETIC_PRIVATE_DATA_MUST_NOT_ESCAPE';

function setup(mode = 'valid') {
  const calls = { network: 0, save: 0, remove: 0 };
  const fetchImpl = async () => { calls.network++; throw new Error(privateMarker); };
  const context = createContext({ URL, fetch: fetchImpl });
  const evaluate = expression => runInContext(expression, context);
  const hit = index => evaluate(fixture.breakpoints[index].condition);
  const value = { accessToken: privateMarker, refreshToken: privateMarker, tokenType: 'Bearer', expiresAt: mode === 'expired' ? '2000-01-01T00:00:00Z' : '2099-01-01T00:00:00Z' };
  let resolvePending;
  context.options = { fetchImpl, store: {
    async load() {
      hit(1);
      if (mode === 'pending') await new Promise(resolve => { resolvePending = resolve; });
      if (mode === 'native-error') { hit(3); throw new Error(privateMarker); }
      hit(2);
      if (mode === 'corrupt') throw new Error(privateMarker);
      return mode === 'missing' ? undefined : value;
    },
    async storageDescription() { return 'macOS Keychain'; },
    async save() { calls.save++; }, async remove() { calls.remove++; },
  } };
  hit(0); hit(4);
  context.credentials = createCodexCredentialManager(context.options);
  hit(5);
  const snapshot = () => JSON.parse(JSON.stringify(evaluate(fixture.snapshot)));
  return { calls, context, hit, evaluate, snapshot, release: () => resolvePending?.() };
}

test('packaged preflight preserves valid credentials in process and exports only safe observations', async () => {
  const probe = setup();
  assert.equal(probe.evaluate(fixture.start), true);
  await tick();
  const state = probe.snapshot();
  assert.equal(state.probeSucceeded, true);
  assert.equal(state.probeSettled, true);
  assert.equal(state.nativeStarted, 1);
  assert.equal(state.nativeCompleted, 1);
  assert.equal(state.credentialsCompleted, 1);
  assert.equal(state.guardInstalled, true);
  assert.equal(JSON.stringify(state).includes(privateMarker), false);
  assert.ok(Object.values(state).every(value => typeof value === 'boolean' || typeof value === 'number'));
  assert.equal(probe.evaluate(fixture.start), false);
  assert.deepEqual(probe.calls, { network: 0, save: 0, remove: 0 });
});

test('authenticated status is not credential readiness: expired credentials block refresh without transport or mutations', async () => {
  const probe = setup('expired');
  await probe.context.credentials.status();
  assert.equal(probe.snapshot().authenticated, true);
  assert.equal(probe.snapshot().authBlocked, 0);
  probe.evaluate(fixture.start); await tick();
  const state = probe.snapshot();
  assert.equal(state.probeSettled, true);
  assert.equal(state.probeSucceeded, false);
  assert.equal(state.authBlocked, 1);
  assert.equal(state.credentialsRejected, 1);
  assert.equal(state.nativeRejected, 0);
  assert.deepEqual(probe.calls, { network: 0, save: 0, remove: 0 });
});

test('pending native read remains observable without awaiting a credential promise in CDP', async () => {
  const probe = setup('pending');
  probe.evaluate(fixture.start); await tick();
  assert.equal(probe.snapshot().nativeStarted, 1);
  assert.equal(probe.snapshot().nativeCompleted, 0);
  assert.equal(probe.snapshot().nativeRejected, 0);
  assert.equal(probe.snapshot().probeSettled, false);
  probe.release(); await tick();
  assert.equal(probe.snapshot().probeSucceeded, true);
});

for (const mode of ['native-error', 'corrupt', 'missing']) {
  test(`credential preparation failure is distinguishable and sanitized: ${mode}`, async () => {
    const probe = setup(mode);
    probe.evaluate(fixture.start); await tick();
    const state = probe.snapshot();
    assert.equal(state.probeSettled, true);
    assert.equal(state.probeSucceeded, false);
    assert.equal(state.credentialsRejected, 1);
    assert.equal(state.nativeRejected, mode === 'native-error' ? 1 : 0);
    assert.equal(state.nativeCompleted, mode === 'native-error' ? 0 : 1);
    assert.equal(JSON.stringify(state).includes(privateMarker), false);
    assert.deepEqual(probe.calls, { network: 0, save: 0, remove: 0 });
  });
}

test('all guarded fetch categories reject without invoking captured transport or exposing input', async () => {
  const probe = setup();
  for (const url of ['https://auth.openai.com/oauth/token', 'https://chatgpt.com/backend-api/codex/models', 'https://chatgpt.com/backend-api/codex/responses', 'https://example.invalid/private']) {
    await assert.rejects(probe.context.fetch(url), /DIAGNOSTIC_NETWORK_BLOCKED/);
  }
  const state = probe.snapshot();
  for (const field of ['authBlocked', 'modelsBlocked', 'generationBlocked', 'otherBlocked']) assert.equal(state[field], 1);
  assert.equal(probe.calls.network, 0);
  assert.equal(JSON.stringify(state).includes('https:'), false);
});

test('missing, ambiguous and moved compiled seams fail closed', () => {
  for (const source of ['', authSource + authSource, authSource.replace('const credentials = createCodexCredentialManager', 'const changed = createCodexCredentialManager')]) {
    assert.throws(() => packagedChatGPTDiagnostics({ authSource: source, storeSource, discoverySource }), /seam unavailable/);
  }
  assert.throws(() => packagedChatGPTDiagnostics({ authSource, storeSource: '', discoverySource }), /seam unavailable/);
  const probe = setup();
  probe.hit(5);
  assert.equal(probe.evaluate(fixture.start), false);
  assert.equal(probe.snapshot().probeStarted, false);
});

test('successful explicit probe does not hide in-flight renderer discovery or native reads', async () => {
  const probe = setup();
  probe.evaluate(fixture.start); await tick();
  assert.equal(packagedCredentialPreflightSettled(probe.snapshot()), true);
  probe.hit(6);
  assert.equal(packagedCredentialPreflightSettled(probe.snapshot()), false);
  probe.hit(7);
  assert.equal(packagedCredentialPreflightSettled(probe.snapshot()), true);
  probe.hit(1);
  assert.equal(packagedCredentialPreflightSettled(probe.snapshot()), false);
  probe.hit(3);
  assert.equal(packagedCredentialPreflightSettled(probe.snapshot()), true);
  assert.equal(probe.snapshot().nativeRejected, 1);
});

for (const failure of ['read', 'constructor', 'unknown', 'throwing-property']) {
  test(`native failure observation is allowlisted and preserves production rejection: ${failure}`, async () => {
    let reads = 0;
    let constructions = 0;
    const error = failure === 'throwing-property'
      ? Object.defineProperty({}, 'code', { get() { throw new Error(privateMarker); } })
      : Object.assign(new Error(failure === 'unknown' ? privateMarker : `${privateMarker}: OSStatus: -25293`),
        { code: failure === 'unknown' ? privateMarker : 'GenericFailure' });
    const entry = { async getPassword() { reads++; throw error; } };
    const context = createContext({ URL, fetch: async () => { throw new Error(privateMarker); },
      options: failure === 'constructor' ? {} : { entry },
      DRAGONS_CREDENTIAL_SERVICE: 'synthetic-service', DRAGONS_CHATGPT_CREDENTIAL_ACCOUNT: 'synthetic-account',
      AsyncEntry: class { constructor() { constructions++; throw error; } },
    });
    runInContext(fixture.breakpoints[0].condition, context);
    assert.equal(constructions, 0, 'instrumentation must preserve lazy native construction');
    assert.ok(context.options.entry, 'never fall through to the real native backend in a fixture');
    const store = createNativeCodexCredentialStore({ entry: context.options.entry });
    await assert.rejects(store.probe(), { name: 'NativeCredentialStoreUnavailableError' });
    const state = JSON.parse(JSON.stringify(runInContext(fixture.snapshot, context)));
    assert.equal(state.nativeErrorsObserved, 1);
    assert.equal(state.nativeErrorGenericFailure, failure === 'read' || failure === 'constructor');
    assert.equal(state.nativeErrorOSStatus, failure === 'read' || failure === 'constructor' ? -25293 : 0);
    assert.equal(state.nativeConstructorRejected, failure === 'constructor' ? 1 : 0);
    assert.equal(reads, failure === 'constructor' ? 0 : 1);
    assert.equal(JSON.stringify(state).includes(privateMarker), false);
    assert.ok(Object.values(state).every(value => typeof value === 'boolean' || typeof value === 'number'));
  });
}

test('native observer preserves successful reads but blocks credential mutation', async () => {
  let writes = 0;
  let removals = 0;
  const context = createContext({ URL, fetch: async () => {}, options: { entry: {
    async getPassword() { return privateMarker; },
    async setPassword() { writes++; }, async deletePassword() { removals++; return true; },
  } } });
  runInContext(fixture.breakpoints[0].condition, context);
  assert.equal(await context.options.entry.getPassword(), privateMarker);
  await assert.rejects(context.options.entry.setPassword(privateMarker));
  await assert.rejects(context.options.entry.deletePassword());
  const state = JSON.parse(JSON.stringify(runInContext(fixture.snapshot, context)));
  assert.equal(state.nativeObserversInstalled, 1);
  assert.equal(state.nativeErrorsObserved, 0);
  assert.equal(state.nativeMutationBlocked, 2);
  assert.equal(writes, 0); assert.equal(removals, 0);
  assert.equal(JSON.stringify(state).includes(privateMarker), false);
});

test('native status and default-keychain classification never exports arbitrary error properties', async () => {
  for (const [error, status, missing] of [
    [{ code: -128, detail: privateMarker }, -128, false],
    [{ osStatus: -25308, message: privateMarker }, -25308, false],
    [{ code: -987654, message: 'OSStatus: -252930' }, 0, false],
    [{ code: 'GenericFailure', message: `A default keychain could not be found ${privateMarker}` }, 0, true],
  ]) {
    const context = createContext({ URL, fetch: async () => {}, options: { entry: {
      async getPassword() { throw error; },
    } } });
    runInContext(fixture.breakpoints[0].condition, context);
    await assert.rejects(context.options.entry.getPassword(), value => value === error);
    const state = JSON.parse(JSON.stringify(runInContext(fixture.snapshot, context)));
    assert.equal(state.nativeErrorOSStatus, status);
    assert.equal(state.nativeErrorDefaultKeychainMissing, missing);
    assert.equal(JSON.stringify(state).includes(privateMarker), false);
  }
});

test('failure labels distinguish local deadlines without printing arbitrary errors', () => {
  assert.equal(packagedDiagnosticFailureClass(new Error('Packaged renderer condition unmet')), 'renderer-deadline');
  assert.equal(packagedDiagnosticFailureClass(new Error('Inspector evaluation timed out')), 'inspector-timeout');
  assert.equal(packagedDiagnosticFailureClass(new Error('Inspector evaluation failed')), 'inspector-evaluation');
  assert.equal(packagedDiagnosticFailureClass({ code: 'ERR_ASSERTION', message: privateMarker }), 'assertion');
  assert.equal(packagedDiagnosticFailureClass(new Error(privateMarker)), 'unclassified');
  assert.equal(packagedDiagnosticFailureClass(Object.defineProperty({}, 'message', { get() { throw new Error(privateMarker); } })), 'unclassified');
});

test('renderer failure snapshot exposes only flags and counts, including incomplete runs', () => {
  const elements = {
    error: { textContent: privateMarker },
    messages: { lastElementChild: { textContent: privateMarker }, childElementCount: 2 },
    approval: { hidden: true }, send: { disabled: true },
  };
  const tools = [{ dataset: { state: 'running' }, textContent: `read_file ${privateMarker}` }];
  const context = createContext({ document: { getElementById: id => elements[id], querySelectorAll: () => tools } });
  const snapshot = () => JSON.parse(JSON.stringify(runInContext(packagedChatGPTRendererSnapshot('synthetic-final'), context)));
  assert.deepEqual(snapshot(), { hasError: true, answerMatches: false, readCompleted: false,
    approvalHidden: true, idle: false, messageCount: 2, toolCount: 1 });
  assert.equal(JSON.stringify(snapshot()).includes(privateMarker), false);
  elements.messages.lastElementChild.textContent = 'synthetic-final';
  tools[0].dataset.state = 'completed';
  elements.send.disabled = false;
  assert.equal(snapshot().answerMatches, true);
  assert.equal(snapshot().readCompleted, true);
  assert.equal(snapshot().idle, true);
  assert.throws(() => packagedChatGPTRendererSnapshot(''), /Invalid diagnostic sentinel/);
});
