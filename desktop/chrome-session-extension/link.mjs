// Shared wire codec. This module also runs unbundled in a Chrome MV3 module worker.
// The ticket key never leaves either process. Origin is a browser boundary, NOT the
// identity proof: both peers must prove possession of the manually transferred key.
const utf8 = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const encode = value => utf8.encode(JSON.stringify(value));
export const parse = bytes => JSON.parse(decoder.decode(bytes));
const fail = () => { throw new Error('Chrome session link unavailable.'); };
export const MAX_FRAME = 102_400; // Includes worst-case JSON escaping of 16,384 UTF-16 units.
const base64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
export const randomToken = () => base64(crypto.getRandomValues(new Uint8Array(32)));
export function tokenBytes(value) {
  if (typeof value !== 'string' || value.length !== 43 || !/^[A-Za-z0-9_-]+$/.test(value)) fail();
  const bytes = Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/') + '='), c => c.charCodeAt(0));
  if (base64(bytes) !== value) fail();
  return bytes;
}
export const importTicket = token => crypto.subtle.importKey('raw', tokenBytes(token), 'HKDF', false, ['deriveKey']);
const hmac = { name: 'HMAC', hash: 'SHA-256', length: 256 };
const aes = { name: 'AES-GCM', length: 256 };
function derive(key, transcript, purpose, algorithm, usages) {
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: encode(transcript),
    info: encode(['dragons.chrome.session.v1', purpose]) }, key, algorithm, false, usages);
}
export async function proofKey(key, port, origin) {
  return derive(key, [port, origin], 'pairing', hmac, ['sign', 'verify']);
}
export async function proof(key, ...message) {
  return base64(await crypto.subtle.sign('HMAC', key, encode(message)));
}
export const verifyProof = (key, signature, ...message) => crypto.subtle.verify('HMAC', key, tokenBytes(signature), encode(message));

// Different keys per direction. Per-key nonce space is partitioned by endpoint;
// counters are implicit, monotonic and never retried/resynchronized after failure.
const lanes = ['ready', 'poll', 'reply', 'close'];
function direction(key, encrypt) {
  const counters = new Map();
  return async (lane, value) => {
    const tag = lanes.indexOf(lane), count = counters.get(lane) ?? 0;
    if (tag < 0 || count >= 65_536) fail();
    const iv = new Uint8Array(12), view = new DataView(iv.buffer);
    view.setUint32(0, tag); view.setUint32(8, count);
    const params = { name: 'AES-GCM', iv, tagLength: 128 };
    if (encrypt) {
      counters.set(lane, count + 1); // reserve BEFORE asynchronous encryption
      const data = encode(value);
      if (data.byteLength + 16 > MAX_FRAME) fail();
      return new Uint8Array(await crypto.subtle.encrypt(params, key, data));
    }
    const data = await crypto.subtle.decrypt(params, key, value);
    // Concurrent requests cannot both consume the same authenticated counter.
    if ((counters.get(lane) ?? 0) !== count) fail();
    counters.set(lane, count + 1);
    return parse(data);
  };
}
export async function sessionCodec(root, port, origin, clientNonce, serverNonce, isClient) {
  const transcript = [port, origin, clientNonce, serverNonce];
  const [c2s, s2c] = await Promise.all(['client-to-host', 'host-to-client'].map(role =>
    derive(root, transcript, role, aes, ['encrypt', 'decrypt'])));
  return { seal: direction(isClient ? c2s : s2c, true), open: direction(isClient ? s2c : c2s, false) };
}

export const exact = (obj, ...keys) => obj !== null && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k));
const id = value => typeof value === 'string' && value.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(value);
export function validCommand(cmd) {
  return exact(cmd, 'type') && cmd.type === 'select' ||
    exact(cmd, 'type', 'selectionId') && cmd.type === 'read' && id(cmd.selectionId) ||
    exact(cmd, 'type', 'selectionId', 'query') && cmd.type === 'google' && id(cmd.selectionId) &&
      typeof cmd.query === 'string' && cmd.query.length > 0 && cmd.query.length <= 2048;
}
export function validResult(type, value) {
  if (value === null) return true;
  if (type === 'read') return typeof value === 'string' && value.length <= 16_384;
  if (type === 'google') return value === true;
  if (type !== 'select' || !exact(value, 'selectionId', 'origin') || !id(value.selectionId) ||
      typeof value.origin !== 'string' || value.origin.length > 261) return false;
  try { const u = new URL(value.origin); return u.protocol === 'https:' && u.origin === value.origin; } catch { return false; }
}

async function post(port, route, body, signal, limit) {
  const resp = await fetch(`http://127.0.0.1:${port}/${route}`, { method: 'POST', body, signal,
    mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/octet-stream' } });
  if (resp.status !== 200 || resp.headers.get('content-type') !== 'application/octet-stream' ||
      !/^[1-9]\d{0,5}$/.test(resp.headers.get('content-length') ?? '')) fail();
  const size = Number(resp.headers.get('content-length'));
  if (size > limit) fail();
  const bytes = new Uint8Array(size), reader = resp.body.getReader();
  let n = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value.length > size - n) { await reader.cancel(); fail(); }
    bytes.set(value, n); n += value.length;
  }
  if (n !== size) fail();
  return bytes;
}

export async function connectChromeSession(ticket, handle, onClose) {
  const origin = globalThis.location?.origin;
  if (!/^chrome-extension:\/\/[a-p]{32}$/.test(origin) || typeof ticket !== 'string' || ticket.length > 64 || typeof handle !== 'function') fail();
  const parts = /^DG1\.([1-9]\d{0,4})\.([A-Za-z0-9_-]{43})$/.exec(ticket);
  if (!parts || parts[0] !== ticket || Number(parts[1]) > 65535) fail();
  const port = Number(parts[1]);
  const life = new AbortController();
  let codec, work, expiry;
  const deadline = () => AbortSignal.any([life.signal, AbortSignal.timeout(15_000)]);
  function close() {
    if (life.signal.aborted) return;
    life.abort(); clearTimeout(expiry);
    const current = codec; codec = undefined;
    if (current) void current.seal('close', null).then(body => post(port, 'close', body, AbortSignal.timeout(2000), 32)).catch(() => {});
    try { onClose?.(); } catch { /* The caller cannot keep the transport alive. */ }
  }
  async function turn(lane, msg) {
    const c = codec;
    const body = await c.seal(lane, msg);
    const reply = await post(port, lane, body, deadline(), lane === 'poll' ? 16_384 : 64);
    const value = await c.open(lane, reply);
    if (life.signal.aborted) fail();
    return value;
  }
  async function perform(cmd) {
    const value = await handle(cmd);
    if (!validResult(cmd.type, value) || life.signal.aborted || await turn('reply', value) !== true) fail();
  }
  async function pump() {
    while (!life.signal.aborted) {
      const cmd = await turn('poll', null);
      if (cmd === null) continue;
      if (!validCommand(cmd)) fail();
      // Keep polling during the Chrome confirmation so host revocation is observable.
      // The server cannot send a second command until it has authenticated our reply.
      if (work) await work;
      if (life.signal.aborted) fail();
      work = perform(cmd).catch(close);
    }
  }
  try {
    const root = await importTicket(parts[2]), auth = await proofKey(root, port, origin), cn = randomToken();
    const hello = encode([cn, await proof(auth, 'client', cn)]);
    const answer = parse(await post(port, 'pair', hello, deadline(), 256));
    if (!Array.isArray(answer) || answer.length !== 2) fail();
    const [sn, signature] = answer;
    tokenBytes(sn);
    if (!await verifyProof(auth, signature, 'host', cn, sn)) fail();
    codec = await sessionCodec(root, port, origin, cn, sn, true);
    if (await turn('ready', null) !== true) fail();
    expiry = setTimeout(close, 15 * 60_000);
    void pump().catch(close);
    return { close };
  } catch { close(); fail(); }
}
