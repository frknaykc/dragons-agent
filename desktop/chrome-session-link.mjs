import { createServer } from 'node:http';
import { importTicket, MAX_FRAME, parse, proof, proofKey, randomToken, sessionCodec, tokenBytes,
  validCommand, validResult, verifyProof } from './chrome-session-extension/link.mjs';

const fail = () => { throw new Error('Chrome session link unavailable.'); };
const routes = new Set(['/pair', '/ready', '/poll', '/reply', '/close']);
const timeout = (fn, ms) => setTimeout(fn, ms).unref();
function send(res, bytes) {
  if (res.destroyed) fail();
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.length });
  res.end(bytes);
}
function deny(res) {
  if (res.headersSent || res.destroyed) return res.destroy();
  res.writeHead(403, { 'Content-Length': 0 }); res.end();
}
async function receive(req, limit) {
  const length = req.headers['content-length'];
  if (!/^[1-9]\d{0,5}$/.test(length ?? '') || Number(length) > limit || req.headers['transfer-encoding'] ||
      req.headers['content-encoding'] || req.headers['content-type'] !== 'application/octet-stream') fail();
  const body = Buffer.alloc(Number(length)); let used = 0;
  for await (const chunk of req) {
    if (chunk.length > body.length - used) fail();
    chunk.copy(body, used); used += chunk.length;
  }
  if (used !== body.length) fail();
  return body;
}

// This is an explicit, single-use manual pairing capability, not Chrome executable or
// installation attestation. No discovery endpoint, cookie, persistence or reconnect.
export function createChromeSessionLink({ extensionId }) {
  if (typeof extensionId !== 'string' || extensionId.length !== 32 || !/^[a-p]+$/.test(extensionId)) fail();
  const origin = `chrome-extension://${extensionId}`, lifetime = new AbortController();
  const server = createServer({ maxHeaderSize: 4096, headersTimeout: 4000, requestTimeout: 6000 });
  const sockets = new Set();
  let port, root, codec, ready = false, started = false, count = 0;
  let expiry, watchdog, pending, selected, poll;
  const alive = () => !lifetime.signal.aborted;
  function forget() { selected?.signal.removeEventListener('abort', close); selected = undefined; }
  function finish(value) {
    const p = pending; pending = undefined;
    if (p) { clearTimeout(p.timer); p.signal.removeEventListener('abort', close); p.resolve(value); }
  }
  function close() {
    if (!alive()) return;
    lifetime.abort(); ready = false; root = codec = undefined;
    clearTimeout(expiry); clearTimeout(watchdog); clearTimeout(poll?.timer); poll = undefined;
    forget(); finish(null); server.close();
    for (const socket of sockets) socket.destroy();
  }
  function expectTraffic(ms) { clearTimeout(watchdog); watchdog = timeout(close, ms); }
  async function respond(res, lane, value) {
    const bytes = await codec.seal(lane, value);
    if (!alive()) fail();
    send(res, bytes);
  }
  function flush(heartbeat = false) {
    if (!poll || (!heartbeat && (!pending || pending.sent))) return;
    const p = poll; poll = undefined; clearTimeout(p.timer);
    let cmd = null;
    if (pending && !pending.sent) { pending.sent = true; cmd = pending.command; }
    void respond(p.res, 'poll', cmd).catch(close);
  }
  async function pair(res, body) {
    const key = root, hello = parse(body);
    if (!key || !Array.isArray(hello) || hello.length !== 2) fail();
    const [cn, signature] = hello; tokenBytes(cn);
    const auth = await proofKey(key, port, origin);
    if (!await verifyProof(auth, signature, 'client', cn) || root !== key || res.destroyed) fail();
    root = undefined; // claim atomically after proof, before constructing any session state
    try {
      const sn = randomToken();
      const next = await sessionCodec(key, port, origin, cn, sn, false);
      const answer = Buffer.from(JSON.stringify([sn, await proof(auth, 'host', cn, sn)]));
      if (!alive()) fail();
      codec = next; expectTraffic(6000); send(res, answer);
    } catch { close(); }
  }
  async function exchange(lane, res, body) {
    const c = codec;
    if (!c) fail();
    const value = await c.open(lane, body); // wrong key/counter: reject without consuming a counter
    if (!alive()) fail();
    try {
      if (res.destroyed) fail();
      res.once('close', () => { if (!res.writableFinished) close(); });
      if (lane === 'close' && value === null) { close(); return; }
      if (lane === 'ready' && !ready && value === null) {
        ready = true; expectTraffic(15_000); clearTimeout(expiry); expiry = timeout(close, 15 * 60_000);
        await respond(res, lane, true); return;
      }
      if (!ready) fail();
      if (lane === 'poll' && value === null && !poll) {
        expectTraffic(15_000); poll = { res, timer: timeout(() => flush(true), 7000) }; flush(); return;
      }
      if (lane !== 'reply' || !pending?.sent || !validResult(pending.command.type, value) || pending.signal.aborted ||
          performance.now() >= pending.deadline) fail();
      const selectionSignal = pending.command.type === 'select' && value !== null ? pending.signal : null;
      // Finish first: a subsequent command (if any) gets its own authenticated reply counter.
      finish(value);
      if (selectionSignal) {
        selected = { id: value.selectionId, deadline: performance.now() + 60_000, signal: selectionSignal };
        selectionSignal.addEventListener('abort', close, { once: true });
      }
      await respond(res, lane, true);
    } catch { close(); }
  }
  async function route(req, res) {
    res.shouldKeepAlive = false; res.setHeader('Cache-Control', 'no-store');
    const h = req.headersDistinct;
    if (!alive() || !port || req.socket.remoteAddress !== '127.0.0.1' ||
        h.host?.length !== 1 || h.host[0] !== `127.0.0.1:${port}` ||
        h.origin?.length !== 1 || h.origin[0] !== origin || !routes.has(req.url)) fail();
    res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      if (req.headers['access-control-request-method'] !== 'POST' ||
          req.headers['access-control-request-headers']?.toLowerCase() !== 'content-type') fail();
      res.setHeader('Access-Control-Allow-Methods', 'POST'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.headers['access-control-request-private-network'] === 'true') res.setHeader('Access-Control-Allow-Private-Network', 'true');
      res.writeHead(204); res.end(); return;
    }
    if (req.method !== 'POST') fail();
    const lane = req.url.slice(1);
    const body = await receive(req, lane === 'pair' ? 256 : lane === 'reply' ? MAX_FRAME : 64);
    if (lane === 'pair') await pair(res, body);
    else await exchange(lane, res, body);
  }
  server.maxConnections = 12; server.maxRequestsPerSocket = 1;
  server.maxHeadersCount = 0; // Never truncate away duplicate Host/Origin; bytes are bounded.
  server.on('connection', socket => {
    sockets.add(socket);
    // Absolute deadline even for an incomplete header/body sent one byte at a time.
    const timer = timeout(() => socket.destroy(), 12_000);
    socket.once('close', () => { sockets.delete(socket); clearTimeout(timer); });
  });
  server.on('request', (req, res) => { void route(req, res).catch(() => deny(res)); });
  server.on('checkContinue', (_req, res) => deny(res));
  server.on('upgrade', (_req, socket) => socket.destroy());
  server.on('connect', (_req, socket) => socket.destroy());
  server.on('clientError', (_err, socket) => socket.destroy());
  server.on('error', close);

  async function start() {
    if (started || !alive()) fail();
    started = true;
    try {
      const token = randomToken(), key = await importTicket(token);
      if (!alive()) fail();
      await new Promise((resolve, reject) => {
        const stop = () => reject(new Error('Chrome session link unavailable.'));
        lifetime.signal.addEventListener('abort', stop, { once: true });
        server.listen({ host: '127.0.0.1', port: 0, backlog: 8, signal: lifetime.signal }, () => {
          lifetime.signal.removeEventListener('abort', stop); resolve();
        });
      });
      if (!alive()) fail();
      port = server.address().port; root = key; expiry = timeout(close, 60_000);
      return `DG1.${port}.${token}`;
    } catch { close(); fail(); }
  }
  function request(command, signal) {
    if (!ready || !alive() || pending || !(signal instanceof AbortSignal) || signal.aborted || !validCommand(command)) return Promise.resolve(null);
    let ms = 10_000;
    if (command.type !== 'select') {
      if (!selected || selected.id !== command.selectionId || selected.signal.aborted) return Promise.resolve(null);
      const remaining = selected.deadline - performance.now();
      if (remaining <= 0) { forget(); return Promise.resolve(null); }
      ms = command.type === 'google' ? remaining : Math.min(ms, remaining);
      signal = AbortSignal.any([selected.signal, signal]);
    }
    forget(); // selection is scoped to this link, this signal, and a single approved operation
    if (++count > 64) { close(); return Promise.resolve(null); }
    return new Promise(resolve => {
      pending = { command, signal, resolve, sent: false, deadline: performance.now() + ms, timer: timeout(close, ms) };
      signal.addEventListener('abort', close, { once: true }); flush();
    });
  }
  return { start, close, select: signal => request({ type: 'select' }, signal),
    read: (selectionId, signal) => request({ type: 'read', selectionId }, signal),
    google: (selectionId, query, signal) => request({ type: 'google', selectionId, query }, signal) };
}
