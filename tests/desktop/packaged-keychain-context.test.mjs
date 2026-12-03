import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { packagedKeychainEnvironment, preparePackagedKeychainContext } from '../acceptance/packaged-keychain-context.mjs';

const configSource = 'export function getDragonsConfigPath(options = {}) {\n const home = options.homeDirectory ?? process.env.HOME;\n return home;\n}';
const tick = () => new Promise((resolve) => setImmediate(resolve));

function inspector(overrides = {}) {
  const listeners = new Set();
  const calls = [];
  const context = { process: { pid: 42, env: { HOME: '/real-home' } }, options: {} };
  const emit = (message) => { for (const listener of listeners) listener({ data: JSON.stringify(message) }); };
  const socket = {
    addEventListener(_type, listener) { listeners.add(listener); },
    removeEventListener(_type, listener) { listeners.delete(listener); },
    send(raw) {
      const message = JSON.parse(raw);
      calls.push(message);
      queueMicrotask(() => {
        if (overrides.timeout) return;
        let result = {};
        if (message.method === 'Debugger.setBreakpointByUrl') result = { breakpointId: 'config-isolation' };
        if (message.method === 'Debugger.evaluateOnCallFrame') {
          result = overrides.evaluationFailure ? { exceptionDetails: { text: 'PRIVATE_ERROR_MUST_NOT_ESCAPE' } }
            : { result: { value: runInNewContext(message.params.expression, context) } };
        }
        emit(overrides.protocolFailure ? { id: message.id, error: { message: 'PRIVATE_ERROR_MUST_NOT_ESCAPE' } } : { id: message.id, result });
      });
    },
  };
  const pause = (initial = false) => emit({ method: 'Debugger.paused', params: {
    callFrames: [{ callFrameId: 'frame' }], hitBreakpoints: initial ? [] : ['config-isolation'],
  } });
  return { socket, calls, context, pause, listeners };
}

const options = { configSource, homeDirectory: '/scratch-home', pid: 42, timeoutMilliseconds: 100 };

test('Keychain acceptance preserves OS HOME and allowlists child environment', () => {
  const environment = packagedKeychainEnvironment({ realHome: '/real-home', appHome: '/scratch-home', root: '/fixture', path: '/bin', API_KEY: 'not-inherited' });
  assert.equal(environment.HOME, '/real-home');
  assert.equal(environment.USERPROFILE, '/real-home');
  assert.equal(environment.TMPDIR, '/fixture');
  assert.equal(environment.API_KEY, undefined);
  assert.deepEqual(Object.keys(environment).sort(), ['APPDATA', 'HOME', 'LOCALAPPDATA', 'PATH', 'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'XDG_CONFIG_HOME'].sort());
});

test('packaged isolation redirects every config lookup without changing HOME', async () => {
  const fake = inspector();
  const guard = await preparePackagedKeychainContext(fake.socket, options);
  assert.deepEqual(fake.calls.map(call => call.method), ['Debugger.enable', 'Debugger.setBreakpointByUrl', 'Runtime.runIfWaitingForDebugger']);
  assert.throws(() => guard.assertReady(), /not ready/);
  fake.pause(true); await tick();
  assert.throws(() => guard.assertReady(), /not ready/);
  fake.pause(); await tick();
  guard.assertReady();
  assert.equal(fake.context.options.homeDirectory, '/scratch-home');
  assert.equal(fake.context.process.env.HOME, '/real-home');
  fake.context.options = {};
  fake.pause(); await tick();
  assert.equal(fake.context.options.homeDirectory, '/scratch-home');
  assert.equal(fake.calls.filter(call => call.method === 'Debugger.resume').length, 3);
  guard.close();
  assert.equal(fake.listeners.size, 0);
  assert.throws(() => guard.assertReady(), /not ready/);
});

test('missing or ambiguous compiled config seam rejects before startup', async () => {
  for (const source of ['', `${configSource}\n${configSource}`]) {
    const fake = inspector();
    await assert.rejects(preparePackagedKeychainContext(fake.socket, { ...options, configSource: source }), /seam is unavailable/);
    assert.deepEqual(fake.calls, []);
    assert.equal(fake.listeners.size, 0);
  }
});

test('wrong inspected PID fails closed without resuming startup', async () => {
  const fake = inspector();
  const guard = await preparePackagedKeychainContext(fake.socket, { ...options, pid: 99 });
  fake.pause(true); await tick();
  assert.throws(() => guard.assertReady(), /not ready/);
  assert.equal(fake.calls.some(call => call.method === 'Debugger.resume'), false);
  guard.close();
});

test('config evaluation error after startup fails closed and stays redacted', async () => {
  const state = {};
  const fake = inspector(state);
  const guard = await preparePackagedKeychainContext(fake.socket, options);
  fake.pause(true); await tick();
  state.evaluationFailure = true;
  fake.pause(); await tick();
  assert.throws(() => guard.assertReady(), { message: 'Packaged config isolation is not ready.' });
  assert.equal(fake.calls.filter(call => call.method === 'Debugger.resume').length, 1);
  guard.close();
});

for (const failure of ['protocolFailure', 'timeout']) {
  test(`inspector ${failure} is bounded, redacted and releases listeners`, async () => {
    const fake = inspector({ [failure]: true });
    await assert.rejects(preparePackagedKeychainContext(fake.socket, { ...options, timeoutMilliseconds: 10 }), { message: 'Packaged context setup failed.' });
    assert.equal(fake.listeners.size, 0);
  });
}
