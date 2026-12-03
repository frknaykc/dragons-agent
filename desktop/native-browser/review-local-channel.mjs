import { X509Certificate, constants } from "node:crypto";
import { lstat, mkdtemp, realpath, rmdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { connect, createServer } from "node:tls";

const protocol = "dragons-read-review/1";
const unavailable = () => new Error("Local browser review channel unavailable.");
const maxFrame = 100_000; // 16,384 JSON-escaped UTF-16 units plus envelope

// Credentials come from the trusted caller, never from paths, argv or environment discovery.
function identity({ cert, key, peerCert }) {
  const own = new X509Certificate(cert), peer = new X509Certificate(peerCert);
  if (own.raw.equals(peer.raw) || own.publicKey.equals(peer.publicKey)) throw unavailable();
  return { options: { cert, key, ca: peerCert, rejectUnauthorized: true, minVersion: "TLSv1.3", maxVersion: "TLSv1.3",
    ALPNProtocols: [protocol], secureOptions: constants.SSL_OP_NO_TICKET }, peer };
}
function verified(socket, peer) {
  return socket.authorized && socket.alpnProtocol === protocol && peer.raw.equals(socket.getPeerCertificate().raw);
}
function boundedSignal(signal) {
  if (!(signal instanceof AbortSignal) || signal.aborted) throw unavailable();
  return AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
}
function makePort(socket, lifetime) {
  const header = Buffer.alloc(4), decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = header, used = 0, frames = 0, writes = 0, closed = false, receive, eof;
  function disconnect() {
    if (closed) return;
    closed = true; lifetime.removeEventListener("abort", disconnect); socket.destroy(); eof?.(); receive = eof = undefined;
  }
  function data(chunk) {
    try {
      for (let i = 0; i < chunk.length && !closed;) {
        const n = Math.min(chunk.length - i, buffer.length - used);
        chunk.copy(buffer, used, i, i + n); i += n; used += n;
        if (used !== buffer.length) continue;
        used = 0;
        if (buffer === header) {
          const size = header.readUInt32LE();
          if (++frames > 4 || !size || size > maxFrame) throw unavailable();
          buffer = Buffer.alloc(size);
        } else {
          const m = JSON.parse(decoder.decode(buffer)); buffer = header;
          if (!receive) throw unavailable();
          receive(m);
        }
      }
    } catch { disconnect(); }
  }
  socket.once("error", disconnect); socket.once("end", disconnect); socket.once("close", disconnect);
  lifetime.addEventListener("abort", disconnect, { once: true });
  if (lifetime.aborted || socket.destroyed) disconnect();
  return { disconnect,
    onMessage: { addListener(fn) { if (closed || receive) throw unavailable(); receive = fn; socket.on("data", data); },
      removeListener(fn) { if (receive === fn) { receive = undefined; socket.off("data", data); } } },
    onDisconnect: { addListener(fn) { if (eof || closed) throw unavailable(); eof = fn; }, removeListener(fn) { if (eof === fn) eof = undefined; } },
    postMessage(m) {
      if (closed || lifetime.aborted || ++writes > 4) { disconnect(); throw unavailable(); }
      const bytes = Buffer.from(JSON.stringify(m));
      if (!bytes.length || bytes.length > maxFrame) { disconnect(); throw unavailable(); }
      const prefix = Buffer.alloc(4); prefix.writeUInt32LE(bytes.length); socket.write(Buffer.concat([prefix, bytes]));
    },
  };
}

/** One local native-helper connection; neither a certificate nor a socket path establishes browser-extension identity. */
export async function listenReviewChannel({ parent, credentials, signal }) {
  const lifetime = boundedSignal(signal), { options, peer } = identity(credentials);
  if (process.platform === "win32" || !isAbsolute(parent) || await realpath(parent) !== parent) throw unavailable();
  const info = await lstat(parent);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) throw unavailable();
  const dir = await mkdtemp(join(parent, "br-")), path = join(dir, "s");
  let server, raw, port, settle, closing;
  const accepted = new Promise((resolve) => { settle = resolve; });
  function close() {
    return closing ??= Promise.resolve().then(async () => {
      lifetime.removeEventListener("abort", abort); settle(null); port?.disconnect(); raw?.destroy();
      if (server?.listening) await new Promise((resolve) => server.close(resolve));
      await rmdir(dir);
    });
  }
  const abort = () => { void close().catch(() => {}); };
  try {
    // Never let a truncated Unix path alias another endpoint.
    if (Buffer.byteLength(path) > 103 || lifetime.aborted) throw unavailable();
    server = createServer({ ...options, requestCert: true, handshakeTimeout: 5000 }, (socket) => {
      if (port || lifetime.aborted || !verified(socket, peer)) { socket.destroy(); abort(); return; }
      // A TLS 1.3 client handshake alone does not prove the server accepted its certificate.
      socket.write(Buffer.from([1])); port = makePort(socket, lifetime); settle(port);
    });
    server.maxConnections = 1;
    server.on("connection", (socket) => { if (raw) { socket.destroy(); return; } raw = socket; raw.once("close", abort); });
    server.on("tlsClientError", abort);
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(path, resolve); });
    server.on("error", abort); lifetime.addEventListener("abort", abort, { once: true });
    if (lifetime.aborted) throw unavailable();
    return { path, accepted, close };
  } catch { await close(); throw unavailable(); }
}

export async function connectReviewChannel({ path, credentials, signal }) {
  const lifetime = boundedSignal(signal), { options, peer } = identity(credentials);
  if (process.platform === "win32" || !isAbsolute(path) || Buffer.byteLength(path) > 103) throw unavailable();
  return new Promise((resolve, reject) => {
    // The pinned certificate identifies the Desktop, not a DNS name. CA validation stays enabled.
    const socket = connect({ ...options, path, checkServerIdentity: (_host, cert) => peer.raw.equals(cert.raw) ? undefined : unavailable() });
    function fail() { socket.destroy(); cleanup(); reject(unavailable()); }
    function cleanup() { lifetime.removeEventListener("abort", fail); socket.off("error", fail); socket.off("close", fail); socket.off("readable", ready); }
    function ready() {
      const ack = socket.read(1);
      if (!ack) return;
      if (lifetime.aborted || ack[0] !== 1) return fail();
      cleanup(); resolve(makePort(socket, lifetime));
    }
    socket.once("error", fail); socket.once("close", fail); lifetime.addEventListener("abort", fail, { once: true });
    socket.once("secureConnect", () => {
      if (lifetime.aborted || !verified(socket, peer)) return fail();
      socket.on("readable", ready); ready();
    });
    if (lifetime.aborted) fail();
  });
}
