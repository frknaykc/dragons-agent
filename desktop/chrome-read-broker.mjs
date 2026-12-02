import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants, closeSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { verifyChromePeer } from './chrome-pairing.mjs';

const unavailable = () => new Error('Chrome reader unavailable.');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const exact = (m, ...keys) => m !== null && typeof m === 'object' && !Array.isArray(m) &&
  Object.keys(m).length === keys.length && keys.every(key => Object.hasOwn(m, key));
const validId = id => typeof id === 'string' && id.length === 36 && uuid.test(id);
function validOrigin(origin) {
  if (typeof origin !== 'string' || origin.length > 261 || !/^https:\/\/[a-z0-9.-]+$/.test(origin)) return false;
  try {
    const u = new URL(origin), h = u.hostname;
    return u.origin === origin && h.includes('.') && h.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
      !/^\d+(?:\.\d+){3}$/.test(h) && !/(?:^|\.)(?:local|localhost|internal|test|invalid|example|onion|home\.arpa)$/.test(h) &&
      h !== 'chromewebstore.google.com' && h !== 'chrome.google.com';
  } catch { return false; }
}

function encode(m) {
  const body = Buffer.from(JSON.stringify(m)), prefix = Buffer.alloc(4); prefix.writeUInt32LE(body.length);
  return Buffer.concat([prefix, body]);
}

// One verified connection, one outstanding operation. No queue and no response IDs: never
// reuse a socket after cancellation, timeout, EOF, or malformed/unsolicited bytes.
function channel(socket, directory, associate, detached) {
  const lifetime = new AbortController(), header = Buffer.alloc(4), decoder = new TextDecoder('utf-8', { fatal: true });
  const expiry = setTimeout(drop, 900_000);
  const helloTimeout = setTimeout(drop, 5000);
  let pending, selected, ready = false, used = 0, buffer = header, requests = 0;
  function forget() { selected?.signal.removeEventListener('abort', drop); selected = undefined; }
  function finish(value) {
    const p = pending; pending = undefined;
    if (p) { p.signal.removeEventListener('abort', drop); clearTimeout(p.timer); p.resolve(value); }
  }
  function drop() {
    if (lifetime.signal.aborted) return;
    lifetime.abort(); clearTimeout(expiry); clearTimeout(helloTimeout); forget(); finish(null); socket.destroy(); detached();
  }
  function data(chunk) {
    try {
      for (let at = 0; at < chunk.length;) {
        if (ready && (!pending || pending.signal.aborted)) return drop();
        const n = Math.min(chunk.length - at, buffer.length - used);
        chunk.copy(buffer, used, at, at + n); used += n; at += n;
        if (used !== buffer.length) continue;
        used = 0;
        if (buffer === header) {
          const size = header.readUInt32LE();
          if (!size || size > (!ready ? 256 : pending.type === 'select' ? 4096 : 100_000)) return drop();
          buffer = Buffer.alloc(size); continue;
        }
        if (at !== chunk.length) return drop();
        const m = JSON.parse(decoder.decode(buffer)); buffer = header;
        if (!ready) {
          if (!exact(m, 'type', 'installation') || !validId(m.installation) ||
              !['chrome-read-v2', 'chrome-link-v1'].includes(m.type) || !associate(m)) return drop();
          clearTimeout(helloTimeout);
          if (m.type === 'chrome-link-v1') {
            socket.pause(); socket.end(encode({ type: 'linked' }), drop); return;
          }
          ready = true; socket.write(encode({ type: 'ready' })); return;
        }
        if (exact(m, 'type') && m.type === 'unavailable') return finish(null);
        if (pending.type === 'select' && exact(m, 'type', 'origin', 'selectionId') && m.type === 'selection' && validOrigin(m.origin) && validId(m.selectionId)) {
          selected = { id: m.selectionId, signal: pending.signal, deadline: performance.now() + 60_000 };
          const signal = pending.signal;
          finish({ origin: m.origin, selectionId: m.selectionId });
          signal.addEventListener('abort', drop, { once: true }); return;
        }
        if (pending.type === 'read' && exact(m, 'type', 'text') && m.type === 'result' && typeof m.text === 'string' && m.text.length <= 16_384) return finish(m.text);
        drop();
      }
    } catch { drop(); }
  }
  socket.once('error', drop); socket.once('close', drop); socket.once('end', drop);
  void verifyChromePeer(directory, socket, lifetime.signal).then(ok => {
    if (!ok || lifetime.signal.aborted) return drop();
    socket.on('data', data); socket.resume();
  }, drop);
  function request(m, signal) {
    if (!ready || lifetime.signal.aborted || pending || !(signal instanceof AbortSignal) || signal.aborted) return Promise.resolve(null);
    if (m.type === 'read') {
      if (!selected || selected.id !== m.selectionId || performance.now() >= selected.deadline || selected.signal.aborted) return Promise.resolve(null);
      signal = AbortSignal.any([selected.signal, signal]);
    }
    forget();
    if (++requests > 64) { drop(); return Promise.resolve(null); }
    return new Promise(resolve => {
      pending = { type: m.type, signal, resolve, timer: setTimeout(drop, 10_000) };
      signal.addEventListener('abort', drop, { once: true });
      try { socket.write(encode(m)); } catch { drop(); }
    });
  }
  return { request, drop };
}

const stat = path => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const same = (a, b) => !!a && !!b && a.dev === b.dev && a.ino === b.ino;
const witness = (dir, st) => join(dir, 'i' + st.ino.toString(16));
function removeOwned(path, identity) { if (same(identity, stat(path))) unlinkSync(path); }
function lock(directory, fd, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(join(directory, 'verify-peer'), ['--lock-directory'], { stdio: ['ignore', 'ignore', 'ignore', fd], env: {}, signal, timeout: 3500, killSignal: 'SIGKILL' });
    child.on('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(unavailable()));
  });
}
function refused(path, signal) {
  return new Promise(resolve => {
    const socket = connect({ path, signal });
    function finish(ok) { socket.destroy(); resolve(ok); }
    socket.setTimeout(1000, () => finish(false)); socket.once('connect', () => finish(false));
    socket.once('error', err => finish(err.code === 'ECONNREFUSED')); socket.once('close', () => finish(false));
  });
}

// A clean restart releases the directory flock. After a crash, recover only an owned,
// dead inode with its matching hard-link witness. Atomic link never replaces an entry.
// parent is a trusted composition/test argument; never supplied by an IPC client.
function bindingStore(parent) {
  // Trusted Desktop state, never a Chrome profile path. No page/selection information is stored.
  const dir = join(parent, 'Dragons Chrome Reader'), file = join(dir, 'linked-installation');
  function checkDir(create) {
    if (realpathSync(parent) !== parent) throw unavailable();
    if (create) { try { mkdirSync(dir, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; } }
    const s = stat(dir);
    if (!s) return false;
    if (!s.isDirectory() || s.uid !== BigInt(process.getuid()) || (s.mode & 0o077n)) throw unavailable();
    return true;
  }
  return {
    get() {
      if (!checkDir(false) || !stat(file)) return null;
      const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const s = fstatSync(fd), buf = Buffer.alloc(65);
        if (!s.isFile() || s.uid !== process.getuid() || (s.mode & 0o077) || s.size !== 64 || readSync(fd, buf) !== 64) throw unavailable();
        const digest = buf.toString('utf8', 0, 64);
        if (!/^[0-9a-f]{64}$/.test(digest)) throw unavailable();
        return digest;
      } finally { closeSync(fd); }
    },
    set(digest) {
      checkDir(true);
      const staging = join(dir, 'link-' + randomBytes(12).toString('hex'));
      writeFileSync(staging, digest, { flag: 'wx', mode: 0o600 });
      try { renameSync(staging, file); } catch (e) { unlinkSync(staging); throw e; }
    },
    clear() { unlinkSync(file); },
  };
}

export function createChromeReadBroker({ directory, parent = '/private/tmp', bindingParent = join(homedir(), 'Library/Application Support') }) {
  const life = new AbortController();
  const store = bindingStore(bindingParent), channels = new Set();
  let starting, closing, fd, dir, path, server, identity, peer, linked;
  function disconnectAll() { for (const c of channels) c.drop(); }
  async function release() {
    disconnectAll();
    try {
      if (identity) {
        removeOwned(path, identity); removeOwned(witness(dir, identity), identity); identity = undefined;
      }
    } finally {
      try { if (server?.listening) await new Promise(resolve => server.close(resolve)); }
      finally { server = undefined; if (fd !== undefined) { closeSync(fd); fd = undefined; } }
    }
  }
  async function start() {
    try {
      if (life.signal.aborted || process.platform !== 'darwin' || !isAbsolute(directory) || realpathSync(parent) !== parent) throw unavailable();
      dir = join(parent, 'dg-cr-' + process.getuid()); path = join(dir, 'read');
      const staging = join(dir, 's' + randomBytes(5).toString('hex'));
      if (Buffer.byteLength(staging) > 103) throw unavailable();
      try { mkdirSync(dir, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
      fd = openSync(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      const d = fstatSync(fd);
      if (d.uid !== process.getuid() || (d.mode & 0o077)) throw unavailable();
      await lock(directory, fd, life.signal);
      linked = store.get();
      const stale = stat(path);
      if (stale) {
        if (!stale.isSocket() || stale.uid !== BigInt(process.getuid()) || !same(stale, stat(witness(dir, stale))) ||
            !await refused(path, life.signal) || life.signal.aborted || !same(stale, stat(path))) throw unavailable();
        removeOwned(path, stale); removeOwned(witness(dir, stale), stale);
      }
      if (life.signal.aborted) throw unavailable();
      server = createServer({ pauseOnConnect: true }, socket => {
        if (life.signal.aborted || !identity) { socket.destroy(); return; }
        const c = channel(socket, directory, hello => {
          const digest = createHash('sha256').update(hello.installation).digest('hex');
          if (hello.type === 'chrome-link-v1') {
            // Only the packaged extension's explicit toolbar gesture may replace the binding.
            // Always invalidate previous selections, including when the origin is unchanged.
            linked = null; peer?.drop(); store.set(digest); linked = digest; return true;
          }
          if (linked !== digest) return false;
          if (peer) {
            // Two sockets asserted the same installation. Require a fresh manual link;
            // do not choose a winner when one disconnects or Desktop restarts.
            linked = null; peer.drop(); store.clear(); return false;
          }
          peer = c; return true;
        }, () => { channels.delete(c); if (peer === c) peer = undefined; });
        channels.add(c);
      });
      server.maxConnections = 8;
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(staging, resolve); });
      if (life.signal.aborted) throw unavailable();
      const bound = stat(staging); if (!bound?.isSocket()) throw unavailable();
      linkSync(staging, witness(dir, bound)); identity = bound;
      linkSync(staging, path); unlinkSync(staging);
      server.on('error', () => { void close().catch(() => {}); });
    } catch { await release(); throw unavailable(); }
  }
  function close() {
    life.abort(); disconnectAll();
    return closing ??= Promise.resolve(starting).catch(() => {}).then(release);
  }
  async function request(message, signal) {
    const chosen = peer;
    if (!chosen || channels.size !== 1) return null;
    const result = await chosen.request(message, signal);
    return peer === chosen && channels.size === 1 ? result : null;
  }
  return Object.freeze({
    start() {
      if (life.signal.aborted) return Promise.reject(unavailable());
      return starting ??= start().catch(e => { starting = undefined; throw e; });
    },
    select(signal) { return request({ type: 'select' }, signal); },
    read(selectionId, signal) { return request({ type: 'read', selectionId }, signal); },
    close,
  });
}
