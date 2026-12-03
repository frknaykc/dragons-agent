import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserReadConversationPrefix } from '../../dist/session-conversation-recovery.js';
import { createSessionStore } from '../../dist/session-store.js';

const owner = { provider: 'fixture', model: 'fixture-model' };
const messages = Array.from({ length: 32 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `row-${i}. ` + '\n'.repeat(300), createdAt: '2026-01-01T00:00:00.000Z' }));
messages.at(-1).content = 'Newest reply. password=fictional-example';

test('recovery bounds quoted history after encoding; observations, metadata and credentials are excluded', () => {
  const session = { ...owner, messages, browserReadRecovery: owner, toolHistory: [{ output: 'PAGE FIXTURE' }] };
  for (const budget of [600, 3200, 120_000]) {
    const prefix = browserReadConversationPrefix(session, budget);
    assert.ok(prefix.length <= Math.min(8000, budget / 2));
    assert.match(prefix, /Newest reply/);
    assert.doesNotMatch(prefix, /row-19\.|PAGE FIXTURE|fictional-example|createdAt/);
  }
  for (const change of [{ provider: 'other' }, { model: 'other' }, { browserReadRecovery: undefined }, { continuation: { responseId: 'safe-next-turn' } }]) {
    assert.equal(browserReadConversationPrefix({ ...session, ...change }), undefined);
  }
});

test('reopening the session preserves the owner marker, but rejects a stale identity or opaque state alongside it', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dragons-conversation-recovery-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const open = () => createSessionStore(dir, { providerIds: ['fixture', 'other'] });
  const store = open();
  const session = await store.create({ ...owner, workingDirectory: dir });
  const marked = { ...session, messages, browserReadRecovery: owner };
  await store.save(marked);
  const resumed = await open().load(session.id);
  assert.deepEqual(resumed.browserReadRecovery, owner);
  assert.match(browserReadConversationPrefix(resumed), /Newest reply/);
  for (const change of [{ provider: 'other' }, { model: 'other' }, { continuation: { responseId: 'sensitive' } }]) {
    await assert.rejects(store.save({ ...marked, ...change }));
  }
});
