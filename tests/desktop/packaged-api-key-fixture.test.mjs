import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { packagedApiKeyFixture } from '../acceptance/packaged-api-key-fixture.mjs';

const profile = `fixture-${'a'.repeat(24)}`;
const fixtureKey = 'b'.repeat(48);
const source = 'const account = apiKeyAccount(profile, provider, slot);';
const fixture = packagedApiKeyFixture({ source, profile, fixtureKey });
function environment({ existing = null, writeFailure = false, deleteFailure = false, ...overrides } = {}) {
  let value = existing;
  const calls = [];
  class AsyncEntry {
    constructor(service, account) { calls.push(['construct', service, account]); }
    async getPassword() { calls.push(['read']); return value; }
    async setPassword(next) { calls.push(['write']); if (writeFailure) throw new Error('PRIVATE'); value = next; }
    async deletePassword() { calls.push(['delete']); if (deleteFailure) throw new Error('PRIVATE'); value = null; }
  }
  const context = { profile, provider: 'openai-api', slot: undefined, injected: undefined,
    AsyncEntry, DRAGONS_CREDENTIAL_SERVICE: 'fixture-service', apiKeyAccount: (name, provider) => `${name}:${provider}`, ...overrides };
  const run = expression => runInNewContext(expression, context);
  const status = () => JSON.parse(JSON.stringify(run(fixture.status)));
  return { context, calls, run, status };
}

test('packaged process creates, reads and removes its own native fixture', async () => {
  const fake = environment();
  assert.equal(fake.run(fixture.condition), false);
  assert.equal(await fake.context.injected.getPassword(), fixtureKey);
  assert.deepEqual(fake.calls.map(call => call[0]), ['construct', 'read', 'write', 'read']);
  assert.deepEqual(fake.status(), { created: true, duplicate: false, started: 1, completed: 1, rejected: 0 });
  assert.equal(await fake.run(fixture.cleanup), true);
  assert.deepEqual(fake.calls.slice(-2).map(call => call[0]), ['delete', 'read']);
  assert.equal(fake.status(), null);
});

test('other profiles, providers and named slots never create or read fixture credentials', () => {
  for (const overrides of [{ profile: 'default' }, { provider: 'anthropic' }, { slot: 'named' }]) {
    const fake = environment(overrides);
    assert.equal(fake.run(fixture.condition), false);
    assert.deepEqual(fake.calls, []);
    assert.equal(fake.context.injected, undefined);
  }
});

test('existing items are not overwritten or deleted by fixture bootstrap', async () => {
  const fake = environment({ existing: 'existing-item' });
  fake.run(fixture.condition);
  await assert.rejects(fake.context.injected.getPassword(), /already exists/);
  assert.equal(await fake.run(fixture.cleanup), false);
  assert.deepEqual(fake.calls.map(call => call[0]), ['construct', 'read']);
  assert.equal(fake.status().rejected, 1);
});

test('failed native creation stays failed and exposes only counters', async () => {
  const fake = environment({ writeFailure: true });
  fake.run(fixture.condition);
  await assert.rejects(fake.context.injected.getPassword());
  assert.deepEqual(fake.status(), { created: false, duplicate: false, started: 1, completed: 0, rejected: 1 });
  assert.equal(JSON.stringify(fake.status()).includes('PRIVATE'), false);
  assert.equal(await fake.run(fixture.cleanup), false);
});

test('native cleanup failure is not reported as successful deletion', async () => {
  const fake = environment({ deleteFailure: true });
  fake.run(fixture.condition);
  await fake.context.injected.getPassword();
  await assert.rejects(fake.run(fixture.cleanup));
  assert.equal(fake.status().created, true);
});

test('duplicate bootstrap is visible without a second native entry', async () => {
  const fake = environment();
  fake.run(fixture.condition);
  await fake.context.injected.getPassword();
  fake.context.injected = undefined; // A second factory invocation gets fresh arguments.
  fake.run(fixture.condition);
  assert.equal(fake.status().duplicate, true);
  assert.equal(await fake.context.injected.getPassword(), fixtureKey);
  assert.equal(fake.status().completed, 2);
  assert.equal(fake.calls.filter(call => call[0] === 'write').length, 1);
  assert.equal(fake.calls.filter(call => call[0] === 'construct').length, 1);
  await fake.run(fixture.cleanup);
});

test('owner cleanup waits for a fixture write started before a renderer failure', async () => {
  const fake = environment();
  fake.run(fixture.condition);
  assert.equal(await fake.run(fixture.cleanup), true);
  assert.equal(fake.status(), null);
  assert.equal(fake.calls.filter(call => call[0] === 'delete').length, 1);
});

test('fixture accepts only bounded synthetic identifiers and one known source seam', () => {
  for (const overrides of [{ profile: 'default' }, { fixtureKey: 'real-key' }, { source: '' }, { source: `${source}\n${source}` }]) {
    assert.throws(() => packagedApiKeyFixture({ source, profile, fixtureKey, ...overrides }));
  }
});
