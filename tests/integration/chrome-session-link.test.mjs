import assert from 'node:assert/strict';
import { request } from 'node:http';
import test from 'node:test';
import { createChromeSessionLink } from '../../desktop/chrome-session-link.mjs';
import { connectChromeSession, randomToken } from '../../desktop/chrome-session-extension/link.mjs';

const extensionId = 'amfjdmfjknepnkjfafgijjdfnebbjepd', origin = `chrome-extension://${extensionId}`;
const selection = { selectionId: 'synthetic-id-02468', origin: 'https://synthetic.example' };
const text = 'Synthetic private page text', query = 'Synthetic private Google query';
const signal = () => new AbortController().signal;
const gate = () => Promise.withResolvers();
const post = (port, path, body, headers = {}, method = 'POST') => new Promise((resolve, reject) => {
  const req = request({ hostname: '127.0.0.1', port, method, path, agent: false,
    headers: { Origin: origin, 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, ...headers } }, res => {
    res.resume(); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
  });
  req.on('error', reject); req.end(body);
});
async function host(t) {
  const server = createChromeSessionLink({ extensionId }); t.after(server.close);
  const ticket = await server.start(); return { server, ticket, port: Number(ticket.split('.')[1]) };
}
function worker(t, inspect = () => {}) {
  // Node fetch does not supply a browser Origin. Only emulate that browser-owned
  // header; both transport endpoints, all bytes, and all crypto remain production.
  const original = globalThis.fetch, previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin } });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const headers = new Headers(init.headers); headers.set('Origin', origin);
    const response = await original(url, { ...init, headers });
    const requestBytes = Buffer.from(init.body), responseBytes = Buffer.from(await response.clone().arrayBuffer());
    return inspect(new URL(url), requestBytes, responseBytes, response) ?? response;
  });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'location', previous); else delete globalThis.location; });
}
const options = { timeout: 6000 };

test('real encrypted roundtrips: exact DTOs, selected one-shot operation, no page, query or ticket on wire', options, async t => {
  const wire = [], calls = [];
  worker(t, (url, req, res) => { wire.push(Buffer.from(url.href), req, res); });
  const { server, ticket } = await host(t);
  assert.equal(await server.select(signal()), null);
  const client = await connectChromeSession(ticket, cmd => {
    calls.push(cmd);
    return cmd.type === 'select' ? selection : cmd.type === 'read' ? text : true;
  }); t.after(client.close);
  const id = selection.selectionId;
  assert.equal(await server.read(id, signal()), null);
  assert.deepEqual(await server.select(signal()), selection);
  assert.equal(await server.read('wrong-id', signal()), null);
  assert.equal(await server.read(id, signal()), text);
  assert.equal(await server.google(id, query, signal()), null);
  assert.deepEqual(await server.select(signal()), selection);
  assert.equal(await server.google(id, query, signal()), true);
  assert.deepEqual(calls, [{ type: 'select' }, { type: 'read', selectionId: id }, { type: 'select' }, { type: 'google', selectionId: id, query }]);
  for (const marker of [ticket.split('.')[2], id, selection.origin, text, query]) assert.ok(!wire.some(b => b.includes(marker)));
});

test('only the exact extension origin, Host and preflight are admitted; ticket key, not Origin, authenticates', options, async t => {
  worker(t);
  const { server, ticket, port } = await host(t);
  const preflight = { 'Access-Control-Request-Headers': 'content-type', 'Access-Control-Request-Method': 'POST' };
  const good = await post(port, '/pair', '', preflight, 'OPTIONS');
  assert.equal(good.status, 204); assert.equal(good.headers['access-control-allow-origin'], origin);
  for (const overrides of [{ Origin: 'null' }, { Origin: origin + '/' }, { Origin: 'https://synthetic.example' }, { Host: 'localhost:' + port }]) {
    const res = await post(port, '/pair', '', { ...preflight, ...overrides }, 'OPTIONS');
    assert.equal(res.status, 403); assert.equal(res.headers['access-control-allow-origin'], undefined);
  }
  assert.equal((await post(port, '/pair', Buffer.alloc(257))).status, 403);
  assert.equal((await post(port, '/pair', '', {}, 'GET')).status, 403);
  await assert.rejects(connectChromeSession(`DG1.${port}.${randomToken()}`, () => null));
  const client = await connectChromeSession(ticket, () => selection); t.after(client.close);
  await assert.rejects(connectChromeSession(ticket, () => null));
  assert.deepEqual(await server.select(signal()), selection);
});

test('packet replay, direction swap and cross-session ciphertext cannot select, settle, or poison a valid session', options, async t => {
  const records = [];
  worker(t, (url, req, res) => { records.push({ port: Number(url.port), path: url.pathname, req, res }); });
  const a = await host(t), b = await host(t);
  const entered = gate(), release = gate();
  const ac = await connectChromeSession(a.ticket, () => selection); t.after(ac.close);
  const bc = await connectChromeSession(b.ticket, async () => { entered.resolve(); await release.promise; return selection; }); t.after(bc.close);
  assert.deepEqual(await a.server.select(signal()), selection);
  const wait = b.server.select(signal()); await entered.promise;
  const ready = records.find(r => r.path === '/ready' && r.port === a.port);
  const hello = records.find(r => r.path === '/pair' && r.port === a.port);
  assert.equal((await post(a.port, '/pair', hello.req)).status, 403);
  assert.equal((await post(a.port, '/ready', ready.req)).status, 403);
  assert.equal((await post(a.port, '/reply', ready.res)).status, 403);
  const validReply = records.find(r => r.path === '/reply' && r.port === a.port);
  assert.equal((await post(b.port, '/reply', validReply.req)).status, 403);
  assert.equal((await post(a.port, '/reply', validReply.req)).status, 403);
  assert.equal(await b.server.select(signal()), null); // no queue
  release.resolve(); assert.deepEqual(await wait, selection);
  assert.deepEqual(await a.server.select(signal()), selection);
});

test('a forged host proof never dispatches extension handlers', options, async t => {
  worker(t, (url, _req, body, res) => {
    if (url.pathname !== '/pair') return;
    const [nonce] = JSON.parse(body.toString());
    return new Response(JSON.stringify([nonce, randomToken()]), { headers: res.headers });
  });
  const { server, ticket } = await host(t);
  let called = false;
  await assert.rejects(connectChromeSession(ticket, () => { called = true; }));
  assert.equal(called, false); assert.equal(await server.select(signal()), null);
});

test('disconnect revokes in-flight work; no late reply, takeover or reuse', options, async t => {
  worker(t);
  const { server, ticket } = await host(t);
  const entered = gate(), release = gate(), gone = gate();
  let callbacks = 0;
  const client = await connectChromeSession(ticket, async cmd => {
    if (cmd.type === 'select') return selection;
    entered.resolve(); await release.promise; return true;
  }, () => { callbacks++; gone.resolve(); });
  assert.deepEqual(await server.select(signal()), selection);
  const waiting = server.google(selection.selectionId, query, signal()); await entered.promise;
  client.close(); client.close(); release.resolve(); await gone.promise;
  assert.equal(await waiting, null); assert.equal(callbacks, 1);
  assert.equal(await server.select(signal()), null);
  await assert.rejects(connectChromeSession(ticket, () => null));
});

test('aborting the original selection revokes a pending confirmation and notifies the extension', options, async t => {
  worker(t);
  const { server, ticket } = await host(t), original = new AbortController();
  const entered = gate(), release = gate(), gone = gate();
  const client = await connectChromeSession(ticket, async cmd => {
    if (cmd.type === 'select') return selection;
    entered.resolve(); await release.promise; return true;
  }, gone.resolve); t.after(client.close);
  await server.select(original.signal);
  const waiting = server.google(selection.selectionId, query, signal()); await entered.promise;
  original.abort(); assert.equal(await waiting, null); await gone.promise;
  release.resolve(); assert.equal(await server.read(selection.selectionId, signal()), null);
});

test('invalid response shapes and overlong text are not exposed; closed-before-listening link cannot resurrect', options, async t => {
  worker(t);
  for (const bad of [{ selectionId: 'id', origin: 'https://synthetic.example/path' }, { ...selection, url: text }, 'x'.repeat(16_385)]) {
    const { server, ticket } = await host(t);
    const client = await connectChromeSession(ticket, cmd => typeof bad === 'string' && cmd.type === 'select' ? selection : bad); t.after(client.close);
    if (typeof bad === 'string') { await server.select(signal()); assert.equal(await server.read(selection.selectionId, signal()), null); }
    else assert.equal(await server.select(signal()), null);
  }
  const stopped = createChromeSessionLink({ extensionId }); const start = stopped.start(); stopped.close();
  await assert.rejects(start); await assert.rejects(stopped.start());
});

// Capture only the operation's synchronous timer registration. Do not replace
// process-wide clocks while Node's HTTP implementation or endpoint cleanup runs.
function operationTimer(t, start) {
  const schedule = globalThis.setTimeout;
  let delay, expire;
  const hook = t.mock.method(globalThis, 'setTimeout', (cb, ms, ...args) => {
    const timer = schedule(cb, ms, ...args);
    delay = ms; expire = () => { clearTimeout(timer); cb(...args); };
    return timer;
  });
  try { const pending = start(); return { pending, delay, expire }; } finally { hook.mock.restore(); }
}

test('an unanswered select times out and revokes the live transport', options, async t => {
  worker(t);
  const { server, ticket } = await host(t), entered = gate(), release = gate(), gone = gate();
  const client = await connectChromeSession(ticket, async () => { entered.resolve(); await release.promise; return selection; }, gone.resolve);
  t.after(client.close);
  const { pending, delay, expire } = operationTimer(t, () => server.select(signal())); await entered.promise;
  assert.equal(delay, 10_000); expire();
  assert.equal(await pending, null); await gone.promise; release.resolve();
  assert.equal(await server.select(signal()), null);
});

test('Google confirmation uses the remaining selection window, not the ordinary 10s request timeout', options, async t => {
  worker(t);
  const { server, ticket } = await host(t), entered = gate(), release = gate();
  const client = await connectChromeSession(ticket, async cmd => {
    if (cmd.type === 'select') return selection;
    entered.resolve(); await release.promise; return true;
  }); t.after(client.close);
  await server.select(signal());
  const { pending, delay } = operationTimer(t, () => server.google(selection.selectionId, query, signal())); await entered.promise;
  assert.ok(delay > 50_000 && delay <= 60_000); release.resolve(); assert.equal(await pending, true);
});
