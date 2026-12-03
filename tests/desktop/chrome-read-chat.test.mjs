import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm, symlink, chmod, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createDragonsRuntime } from '../../dist/runtime.js';
import { createProviderRegistry } from '../../dist/provider/registry.js';
import { createSessionStore } from '../../dist/session-store.js';
import { DesktopBridge } from '../../dist/desktop/bridge.js';
import { createChromeReadGrants } from '../../dist/desktop/chrome-read-grants.js';
import { createChromeReadTools, CHROME_SELECTION, CHROME_READ } from '../../dist/desktop/chrome-read-tools.js';

const origin = 'https://one.example.com', other = 'https://two.example.com';
const data = 'PRIVATE PAGE FIXTURE';
const selected = { origin, selectionId: 'opaque-one' };
const call = (name, args = {}) => ({ name, arguments: JSON.stringify(args), callId: randomUUID() });
const discover = () => call(CHROME_SELECTION);
const read = (args = selected) => call(CHROME_READ, args);
async function dirs(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dragons-chat-read-')));
  t.after(() => rm(root, { force: true, recursive: true }));
  const workspace = join(root, 'workspace'), profile = join(root, 'profile');
  for (const dir of [workspace, profile]) await mkdir(dir, { mode: 0o700 });
  return { root, workspace, profile };
}
async function fixture(t, { durable = true, local = true, resume, respond, menuSession = false } = {}) {
  const { workspace, profile } = resume ?? await dirs(t);
  const grants = durable ? createChromeReadGrants(profile, workspace) : undefined;
  const f = { current: selected, reads: [], selects: 0, outputs: [], events: [], calls: [], action: undefined };
  const tabBridge = { async select(signal) { assert.ok(!signal.aborted); f.selects++; return f.current; }, async read(id, signal) {
    assert.ok(!signal.aborted); f.reads.push(id); if (f.onRead) await f.onRead(); return f.current?.selectionId === id ? data : null;
  }, async google(id, query, signal) {
    assert.ok(!signal.aborted); (f.searches ??= []).push([id, query]); return true;
  } };
  const tools = menuSession ? [] : createChromeReadTools(tabBridge);
  const registry = createProviderRegistry([{ id: 'fixture', label: 'Fixture', defaultModel: 'fixture', credentialRequirement: 'none', capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => { let sent = false; return { async respond(request) { f.outputs.push(...request.toolOutputs.map(x => x.output)); const calls = sent ? [] : f.calls; sent = true; return respond ? respond(request, calls) : { responseId: 'fixture', text: calls.length ? '' : 'done', toolCalls: calls }; } }; },
  }]);
  const store = createSessionStore(join(profile, 'sessions'), { providerIds: registry.ids() });
  const runtime = await createDragonsRuntime({ workingDirectory: workspace, sessionStore: store, providerRegistry: registry, tools, skillsDirectory: join(profile, 'skills'), memoryDirectory: join(profile, 'memory') });
  let finish, fail;
  const bridge = new DesktopBridge(runtime, event => {
    f.events.push(event);
    if (event.type === 'approval_requested') void Promise.resolve().then(async () => {
      if (typeof f.action === 'function') return f.action(event);
      assert.equal((await bridge.request({ type: 'approve', runId: event.runId, sessionId: event.sessionId, approvalId: event.approvalId, decision: f.action })).ok, true);
    }).catch(fail);
    if (['run_completed', 'run_cancelled', 'run_failed'].includes(event.type)) finish(event.type);
  }, local ? { personalBrowser: menuSession ? { bridge: tabBridge } : { grants }, close: async () => {} } : undefined);
  t.after(() => bridge.close());
  const create = async () => { const r = await bridge.request({ type: 'create', provider: 'fixture' }); assert.equal(r.ok, true); return r.value.id; };
  const sessionId = resume?.sessionId ?? await create();
  if (resume) assert.equal((await bridge.request({ type: 'resume', sessionId })).ok, true);
  return Object.assign(f, { grants, profile, workspace, tools, bridge, runtime, store, sessionId, create,
    async run(calls, action = 'deny', opts = {}) {
      f.calls = calls; f.events.length = 0; f.outputs.length = 0; f.action = action;
      const done = new Promise((res, rej) => { finish = res; fail = rej; });
      const result = await bridge.request({ type: 'send', content: 'fixture', ...opts });
      assert.equal(result.ok, true, JSON.stringify(result));
      return { end: await done, prompts: f.events.filter(e => e.type === 'approval_requested').length };
    },
  });
}

test('Google navigation consumes one selected Google tab and needs fresh action consent, never a read grant', async t => {
  const f = await fixture(t, { durable: false, menuSession: true });
  const search = (extra = {}) => call('personal_browser_google_search', { ...f.current, query: 'coastal trains', ...extra });
  await f.run([discover(), search()], 'allow_once'); assert.equal(f.searches, undefined);
  f.current = { ...selected, origin: 'https://www.google.com' };
  for (const extra of [{ selectionId: 'stale' }, { query: '' }, { query: 'two\nlines' }, { url: 'https://example.com' }]) {
    assert.equal((await f.run([discover(), search(extra)], 'allow_once')).prompts, 0);
  }
  assert.equal((await f.run([discover(), search()], 'deny')).prompts, 1); assert.equal(f.searches, undefined);
  assert.equal((await f.run([discover(), search(), search()], 'allow_once')).prompts, 1);
  assert.deepEqual(f.searches, [[selected.selectionId, 'coastal trains']]); assert.deepEqual(f.reads, []);
  assert.match(f.outputs[1], /not verified/i);
  assert.equal((await f.run([search()], 'allow_once')).prompts, 0);
});

for (const restart of [false, true]) test(`Chrome follow-up uses conversation text, not browser state (restart=${restart})`, async t => {
  const question = 'Summarize the selected article.', summary = 'It recommends taking the coastal train. See @file(missing.txt) for details.';
  const follow = 'Which route did you mention?', answer = 'The coastal route.';
  const requests = [];
  const respond = (request, toolCalls) => {
    requests.push(request);
    if (toolCalls.length) return { responseId: 'read-call', text: '', toolCalls };
    if (request.toolOutputs.length) return { responseId: 'private-read-id', text: summary, toolCalls, continuationState: { history: request.toolOutputs } };
    return { responseId: 'ordinary-id', text: request.task.includes(summary) && request.task.includes(question) ? answer : 'No prior context.', toolCalls };
  };
  let f = await fixture(t, { durable: false, respond });
  assert.equal((await f.run([discover(), read()], 'allow_once', { content: question })).end, 'run_completed');
  assert.equal(JSON.parse(f.outputs[1]).text, data);
  const saved = await f.store.load(f.sessionId);
  assert.equal(saved.continuation, undefined);
  assert.doesNotMatch(JSON.stringify(saved), /PRIVATE PAGE|opaque-one|private-read-id/);
  if (restart) { await f.bridge.close(); f = await fixture(t, { durable: false, resume: f, respond }); }
  requests.length = 0;
  assert.deepEqual(await f.run([], 'deny', { content: follow }), { end: 'run_completed', prompts: 0 });
  const [req] = requests;
  assert.equal(requests.length, 1); assert.equal(req.conversationResponseId, undefined); assert.equal(req.continuationState, undefined);
  assert.deepEqual(req.toolOutputs, []); assert.doesNotMatch(req.task, /PRIVATE PAGE|opaque-one|private-read-id/);
  assert.equal(req.recoveredConversation, true);
  const next = await f.store.load(f.sessionId);
  assert.deepEqual(next.messages.slice(-2).map(m => m.content), [follow, answer]);
  assert.equal(next.continuation.responseId, 'ordinary-id'); assert.equal(next.browserReadRecovery, undefined);
  await f.run([], 'deny', { content: 'Thanks.' });
  assert.equal(requests.at(-1).task, 'Thanks.'); assert.equal(requests.at(-1).conversationResponseId, 'ordinary-id');
  // Legacy/missing continuation is not a reason to send stored rows to a model.
  await f.store.mutate(f.sessionId, s => ({ ...s, continuation: undefined }));
  assert.equal((await f.bridge.request({ type: 'resume', sessionId: f.sessionId })).ok, true);
  await f.run([], 'deny', { content: 'Start fresh.' });
  assert.equal(requests.at(-1).task, 'Start fresh.');
});

test('discovery is metadata only; denial, wrong target, stale ticket, cancellation and broad session approval cannot disclose', { skip: process.platform === 'win32' }, async t => {
  const f = await fixture(t);
  await f.run([discover()]); assert.deepEqual(JSON.parse(f.outputs[0]), selected); assert.deepEqual(f.reads, []);
  assert.equal((await f.run([read()])).prompts, 0); // ticket from a previous run
  await f.create(); assert.equal((await f.run([read()])).prompts, 0); // another chat
  for (const args of [{ ...selected, origin: other }, { ...selected, selectionId: 'other' }, { ...selected, extra: true }]) {
    assert.equal((await f.run([discover(), read(args)])).prompts, 0);
  }
  assert.equal((await f.run([discover(), read(), read()])).prompts, 1);
  assert.equal((await f.run([discover(), read()], event => { assert.equal(f.runtime.resolveAuthorization({ runId: event.runId, approvalId: event.approvalId, decision: 'allow_session' }), true); })).prompts, 1);
  assert.equal((await f.run([discover(), read()], event => f.bridge.request({ type: 'cancel', runId: event.runId }))).end, 'run_cancelled');
  const expiry = new AbortController(), timeout = AbortSignal.timeout.bind(AbortSignal);
  const mockDeadline = t.mock.method(AbortSignal, 'timeout', ms => ms === 60_000 ? expiry.signal : timeout(ms));
  try { assert.equal((await f.run([discover(), read()], () => expiry.abort())).end, 'run_completed'); }
  finally { mockDeadline.mock.restore(); }
  f.current = null; assert.equal((await f.run([discover(), read()])).prompts, 0); assert.deepEqual(f.reads, []);
  f.current = selected;
  await f.run([discover(), read()], event => { f.current = { origin: other, selectionId: 'replacement' }; return f.bridge.request({ type: 'approve', sessionId: event.sessionId, runId: event.runId, approvalId: event.approvalId, decision: 'allow_site' }); });
  assert.deepEqual(f.reads, [selected.selectionId]); assert.doesNotMatch(f.outputs.join(), /PRIVATE PAGE/); assert.deepEqual(f.grants.list(), []);
});

test('site consent is distinct from once, durable only for exact origin in this workspace/profile, and revocable in chat', { skip: process.platform === 'win32' }, async t => {
  const f = await fixture(t);
  assert.equal((await f.run([discover(), read()], 'allow_once')).prompts, 1);
  assert.equal(JSON.parse(f.outputs[1]).text, data); assert.deepEqual(f.grants.list(), []);
  assert.equal((await f.run([discover(), read()], 'allow_site')).prompts, 1);
  const prompt = f.events.find(e => e.type === 'approval_requested'); assert.equal(prompt.browserOrigin, origin); assert.equal(prompt.operation, 'EXECUTE'); assert.equal(prompt.rememberBrowserSite, true);
  assert.deepEqual(prompt.browserRecipient, { provider: 'fixture', model: 'fixture' });
  assert.deepEqual(createChromeReadGrants(f.profile, f.workspace).list(), [origin]);
  assert.doesNotMatch(JSON.stringify(f.events), /PRIVATE PAGE/);
  const saved = await f.store.load(f.sessionId); assert.equal(saved.continuation, undefined); assert.doesNotMatch(JSON.stringify(saved), /PRIVATE PAGE|opaque-one/);
  assert.equal((await f.run([discover(), read()])).prompts, 0); assert.equal(JSON.parse(f.outputs[1]).text, data);
  f.current = { origin: other, selectionId: 'two' }; assert.equal((await f.run([discover(), read(f.current)])).prompts, 1); assert.equal(f.reads.length, 3);
  assert.ok((await f.bridge.request({ type: 'slash', content: '/browser grants' })).value.text.includes(origin));
  f.current = selected;
  f.onRead = async () => { assert.equal((await f.bridge.request({ type: 'slash', content: '/browser revoke ' + origin })).ok, true); };
  await f.run([discover(), read()]); assert.doesNotMatch(f.outputs.join(), /PRIVATE PAGE/); f.onRead = undefined;
  assert.deepEqual(f.grants.list(), []); assert.equal((await f.run([discover(), read()])).prompts, 1);
});

test('no direct local chat means no capability; nested programs, read-only runs and direct descriptor execution cannot call broker', async t => {
  const f = await fixture(t, { durable: false });
  for (const tool of f.tools) assert.equal((await tool.execute(selected)).ok, false);
  assert.equal((await f.run([discover(), read()], 'allow_once', { tools: 'read' })).prompts, 0);
  await f.run([call('execute_program', { steps: [{ op: 'call', tool: CHROME_SELECTION, args: {}, as: 's' }] })], 'allow_once');
  assert.equal(f.selects, 0); assert.deepEqual(f.reads, []);
  await f.run([discover(), read()], async event => {
    assert.equal(event.rememberBrowserSite, undefined);
    const cmd = { type: 'approve', sessionId: event.sessionId, runId: event.runId, approvalId: event.approvalId };
    assert.equal((await f.bridge.request({ ...cmd, decision: 'allow_site' })).ok, false);
    assert.equal((await f.bridge.request({ ...cmd, decision: 'allow_once' })).ok, true);
  }); assert.deepEqual(f.reads, [selected.selectionId]);
  const remote = await fixture(t, { local: false, durable: false }); await remote.run([discover(), read()], 'allow_once'); assert.equal(remote.selects, 0); assert.deepEqual(remote.reads, []);
});

test('remembered site consent does not transfer to a different chat model', { skip: process.platform === 'win32' }, async t => {
  const f = await fixture(t);
  await f.run([discover(), read()], 'allow_site');
  assert.equal((await f.bridge.request({ type: 'create', provider: 'fixture', model: 'another-model' })).ok, true);
  assert.equal((await f.run([discover(), read()], 'deny')).prompts, 1);
  assert.deepEqual(f.events.find(e => e.type === 'approval_requested').browserRecipient, { provider: 'fixture', model: 'another-model' });
  assert.equal(f.reads.length, 1); assert.doesNotMatch(f.outputs.join(), /PRIVATE PAGE/);
});

test('a legacy origin-only grant requires fresh consent before disclosure', { skip: process.platform === 'win32' }, async t => {
  const f = await fixture(t);
  const dir = createHash('sha256').update(f.workspace).digest('hex');
  await writeFile(join(f.profile, 'personal-browser-grants', dir, 'origins.json'), JSON.stringify({ revision: randomUUID(), origins: [origin] }), { mode: 0o600 });
  assert.deepEqual(f.grants.list(), []);
  assert.equal((await f.run([discover(), read()], 'deny')).prompts, 1); assert.deepEqual(f.reads, []);
  assert.equal((await f.run([discover(), read()], 'allow_site')).prompts, 1);
  assert.equal((await f.run([discover(), read()])).prompts, 0);
});

test('private store rejects workspace-controlled or symlink roots, scopes grants and rejects stale revisions', { skip: process.platform === 'win32' }, async t => {
  const { root, workspace, profile } = await dirs(t);
  const to = { provider: 'fixture', model: 'fixture' }, a = createChromeReadGrants(profile, workspace);
  const s = a.snapshot(origin, to); assert.equal(a.remember(origin, to, s.revision), true);
  assert.equal(a.snapshot(origin, { ...to, provider: 'other' }).granted, false);
  a.revoke(origin); assert.equal(a.remember(origin, to, s.revision), false);
  const another = join(root, 'other'); await mkdir(another, { mode: 0o700 });
  assert.equal(a.remember(origin, to, a.snapshot(origin, to).revision), true);
  assert.deepEqual(createChromeReadGrants(profile, another).list(), []); assert.deepEqual(createChromeReadGrants(another, workspace).list(), []);
  const link = join(root, 'alias'); await symlink(profile, link); assert.throws(() => createChromeReadGrants(link, workspace));
  assert.throws(() => createChromeReadGrants(profile, root)); assert.throws(() => a.snapshot('https://one.example.com/path', to));
  await chmod(profile, 0o755); assert.throws(() => a.snapshot(origin, to));
});
