import { createHash, randomBytes } from "node:crypto";
import { connect, type Socket } from "node:net";
import { Duplex, type Readable, type Writable } from "node:stream";

/** Transport only: the caller must independently enforce a fixed trusted image,
 * --network none, read-only root, unprivileged user, cap-drop ALL, no mounts and
 * ownership of the child process. This is not a BrowserDriver. Never pass these
 * streams or the CDP connection to model-supplied code. */
export type BrowserStdioBridgeOptions = {
  input: Readable;
  output: Writable;
  egressSocketPath: string;
  signal?: AbortSignal;
  /** Test-only dialer; production always uses the private Unix CONNECT socket. */
  dialEgress?: (path: string) => Socket;
};
export type BrowserStdioBridge = {
  /** Opens a byte stream to Chromium's container-local 127.0.0.1:9222.
   * No host TCP/CDP listener is created. Caller owns and destroys this stream. */
  openCdp(): Duplex;
  /** Discover Chromium's loopback CDP URL, validate it, and perform a checked
   * WebSocket HTTP Upgrade over a fresh stdio channel. Caller owns the socket. */
  connectCdpWebSocket(): Promise<Duplex>;
  close(): void;
};
const LIMIT = 16 * 1024;
const MAX_STREAMS = 16;
const MAX_TOTAL = 16 * 1024 * 1024;
const TIMEOUT = 60_000;
const OPEN_EGRESS = 1, OPEN_CDP = 2, DATA = 3, END = 4, CLOSE = 5, PAUSE = 6, RESUME = 7;

type Channel = { socket: Duplex; cdp: boolean; sent: number; received: number; timer: NodeJS.Timeout; remotePaused: boolean; localPaused: boolean };

export function createBrowserStdioBridge(options: BrowserStdioBridgeOptions): BrowserStdioBridge {
  if (!options || !options.input || !options.output || typeof options.egressSocketPath !== "string" ||
    !options.egressSocketPath.startsWith("/") || options.egressSocketPath.length > 100 || options.signal?.aborted) {
    throw new Error("Invalid browser bridge transport.");
  }
  const channels = new Map<number, Channel>();
  // A local close can cross bounded DATA/END/control frames already in flight.
  // Remember only recently locally closed IDs; arbitrary unknown frames still fail shut.
  const recentlyClosed = new Map<number, number>();
  const rememberClosed = (id: number): void => {
    recentlyClosed.set(id, 0);
    if (recentlyClosed.size > 64) recentlyClosed.delete(recentlyClosed.keys().next().value!);
  };
  const dial = options.dialEgress ?? ((path: string) => connect({ path }));
  let closed = false;
  let nextId = 2;
  let pending = Buffer.alloc(0);
  let outputBlocked = false;
  const sources = (): void => { for (const channel of channels.values()) {
    if (channel.cdp) continue;
    if (closed || outputBlocked || channel.remotePaused) channel.socket.pause();
    else channel.socket.resume();
  } };
  const send = (kind: number, id: number, data: Buffer = Buffer.alloc(0)): void => {
    if (closed || data.length > LIMIT) return;
    const header = Buffer.allocUnsafe(9);
    header.writeUInt8(kind, 0);
    header.writeUInt32BE(id, 1);
    header.writeUInt32BE(data.length, 5);
    // One bounded write keeps header and payload ordered even under backpressure.
    if (!options.output.write(data.length ? Buffer.concat([header, data]) : header)) {
      outputBlocked = true;
      sources();
    }
    if (options.output.writableLength > 128 * 1024) close();
  };
  const drop = (id: number, notify = true): void => {
    const channel = channels.get(id);
    if (!channel) return;
    channels.delete(id);
    clearTimeout(channel.timer);
    channel.socket.destroy();
    if (notify) { rememberClosed(id); send(CLOSE, id); }
  };
  const add = (id: number, socket: Duplex, cdp = false): void => {
    const channel: Channel = { socket, cdp, sent: 0, received: 0, remotePaused: false, localPaused: false, timer: setTimeout(() => drop(id), TIMEOUT) };
    channels.set(id, channel);
    if (!cdp) {
      socket.pause();
      socket.on("data", (chunk: Buffer) => {
        channel.sent += chunk.length;
        if (channel.sent > MAX_TOTAL || closed) { drop(id); return; }
        for (let offset = 0; offset < chunk.length && !closed; offset += LIMIT) send(DATA, id, chunk.subarray(offset, offset + LIMIT));
      });
      socket.on("end", () => { if (channels.has(id)) send(END, id); });
      socket.on("drain", () => {
        if (channel.localPaused) { channel.localPaused = false; send(RESUME, id); }
      });
    }
    socket.on("error", () => drop(id));
    socket.on("close", () => drop(id));
    sources();
  };
  const fail = (): void => { close(); };
  const handle = (kind: number, id: number, payload: Buffer): void => {
    if (!id || (kind !== DATA && payload.length) || kind < OPEN_EGRESS || kind > RESUME) { fail(); return; }
    if (kind === OPEN_CDP || (kind === OPEN_EGRESS && id % 2 !== 1)) { fail(); return; }
    if (kind === OPEN_EGRESS) {
      if (id % 2 !== 1 || channels.has(id) || channels.size >= MAX_STREAMS) { fail(); return; }
      let socket: Socket;
      try { socket = dial(options.egressSocketPath); } catch { send(CLOSE, id); return; }
      add(id, socket);
      socket.once("connect", () => { if (channels.has(id)) socket.resume(); });
      return;
    }
    const channel = channels.get(id);
    if (!channel) {
      const ignored = recentlyClosed.get(id);
      if (ignored !== undefined) {
        if (kind === CLOSE) { recentlyClosed.delete(id); return; }
        if ((kind === END || kind === PAUSE || kind === RESUME) && ignored < 64 * 1024) {
          recentlyClosed.set(id, ignored + 1); return;
        }
        if (kind === DATA && payload.length && ignored + payload.length <= 64 * 1024) {
          recentlyClosed.set(id, ignored + payload.length); return;
        }
      }
      fail(); return;
    }
    if (kind === DATA) {
      if (!payload.length || (channel.received += payload.length) > MAX_TOTAL) { fail(); return; }
      if (channel.cdp) {
        if (channel.socket.readableLength > 64 * 1024) { fail(); return; }
        if (!channel.socket.push(payload) && !channel.localPaused) { channel.localPaused = true; send(PAUSE, id); }
      } else {
        if (channel.socket.writableLength > 64 * 1024) { fail(); return; }
        if (!channel.socket.write(payload) && !channel.localPaused) { channel.localPaused = true; send(PAUSE, id); }
      }
    } else if (kind === END) { if (channel.cdp) channel.socket.push(null); else channel.socket.end(); }
    else if (kind === CLOSE) drop(id, false);
    else if (kind === PAUSE) { channel.remotePaused = true; sources(); }
    else if (kind === RESUME) { channel.remotePaused = false; sources(); }
  };
  const onData = (chunk: Buffer): void => {
    // Do not retain arbitrary untrusted input. Node typically emits <=64 KiB;
    // parse slices to bound the accumulator independently of producer chunk size.
    for (let offset = 0; offset < chunk.length && !closed; offset += LIMIT) {
      pending = Buffer.concat([pending, chunk.subarray(offset, offset + LIMIT)]);
      while (pending.length >= 9 && !closed) {
        const length = pending.readUInt32BE(5);
        if (length > LIMIT) { fail(); return; }
        if (pending.length < 9 + length) break;
        const kind = pending[0]!;
        const id = pending.readUInt32BE(1);
        const payload = pending.subarray(9, 9 + length);
        pending = pending.subarray(9 + length);
        handle(kind, id, payload);
      }
    }
  };
  const onDrain = (): void => { outputBlocked = false; sources(); };
  const close = (): void => {
    if (closed) return;
    closed = true;
    options.signal?.removeEventListener("abort", close);
    options.input.off("data", onData);
    options.input.off("end", close);
    options.input.off("error", close);
    options.output.off("error", close);
    options.output.off("close", close);
    options.output.off("drain", onDrain);
    for (const id of channels.keys()) drop(id, false);
    pending = Buffer.alloc(0);
  };
  options.input.on("data", onData);
  options.input.once("end", close);
  options.input.once("error", close);
  options.output.once("error", close);
  options.output.once("close", close);
  options.output.on("drain", onDrain);
  options.signal?.addEventListener("abort", close, { once: true });
  const readResponse = (socket: Duplex, request: string): Promise<{ headers: string; body: Buffer }> => new Promise((resolve, reject) => {
    let bytes = Buffer.alloc(0);
    const timer = setTimeout(() => finish(new Error("Browser CDP handshake timed out.")), 5_000);
    const finish = (error?: Error, headers?: string, body?: Buffer): void => {
      clearTimeout(timer);
      socket.off("data", onChunk);
      socket.off("error", onError);
      socket.off("close", onClose);
      if (error) { socket.destroy(); reject(error); }
      else { socket.pause(); resolve({ headers: headers!, body: body! }); }
    };
    const onError = (error: Error): void => finish(error);
    const onClose = (): void => finish(new Error("Browser CDP connection closed."));
    const onChunk = (chunk: Buffer): void => {
      bytes = Buffer.concat([bytes, chunk]);
      if (bytes.length > 8192) { finish(new Error("Browser CDP response too large.")); return; }
      const marker = bytes.indexOf("\r\n\r\n");
      if (marker >= 0) finish(undefined, bytes.subarray(0, marker + 4).toString("latin1"), bytes.subarray(marker + 4));
    };
    socket.on("data", onChunk);
    socket.once("error", onError);
    socket.once("close", onClose);
    socket.write(request);
  });
  const bridge: BrowserStdioBridge = {
    openCdp(): Duplex {
      if (closed || channels.size >= MAX_STREAMS) throw new Error("Browser bridge unavailable.");
      const id = nextId;
      nextId += 2;
      if (nextId > 0xfffffffe) { close(); throw new Error("Browser bridge stream identifiers exhausted."); }
      // A local Duplex is a byte pipe, not an exposed TCP listener.
      const socket = new Duplex({
        read() {
          const channel = channels.get(id);
          if (channel?.localPaused) { channel.localPaused = false; send(RESUME, id); }
        },
        write(chunk: Buffer, _encoding, callback) {
          const channel = channels.get(id);
          if (!channel || channel.sent + chunk.length > MAX_TOTAL) { callback(new Error("Browser CDP stream closed or over limit.")); return; }
          for (let offset = 0; offset < chunk.length; offset += LIMIT) send(DATA, id, chunk.subarray(offset, offset + LIMIT));
          channel.sent += chunk.length;
          callback();
        },
        final(callback) { send(END, id); callback(); },
        destroy(error, callback) { drop(id); callback(error); },
      });
      add(id, socket, true);
      send(OPEN_CDP, id);
      return socket;
    },
    async connectCdpWebSocket(): Promise<Duplex> {
      const discovery = bridge.openCdp();
      let path: string;
      try {
        const response = await readResponse(discovery, "GET /json/version HTTP/1.1\r\nHost: 127.0.0.1:9222\r\nConnection: close\r\n\r\n");
        if (!/^HTTP\/1\.1 200\b/.test(response.headers)) throw new Error("Browser CDP discovery refused.");
        const size = /^content-length:\s*(\d+)\s*$/im.exec(response.headers)?.[1];
        if (!size || Number(size) > 4096 || Number(size) < 1) throw new Error("Browser CDP discovery size invalid.");
        let body = response.body;
        if (body.length > Number(size)) throw new Error("Browser CDP discovery response invalid.");
        if (body.length < Number(size)) {
          body = Buffer.concat([body, await new Promise<Buffer>((resolve, reject) => {
            const chunks: Buffer[] = [];
            const timer = setTimeout(() => { cleanup(); reject(new Error("Browser CDP discovery timed out.")); }, 5_000);
            const cleanup = (): void => { clearTimeout(timer); discovery.off("data", onData); discovery.off("close", onClose); discovery.off("error", onError); };
            const onData = (chunk: Buffer): void => {
              chunks.push(chunk);
              const total = chunks.reduce((sum, item) => sum + item.length, 0);
              if (total > Number(size)) { cleanup(); reject(new Error("Browser CDP discovery overflow.")); }
              else if (total + response.body.length === Number(size)) { cleanup(); resolve(Buffer.concat(chunks)); }
            };
            const onClose = (): void => { cleanup(); reject(new Error("Browser CDP discovery closed.")); };
            const onError = (error: Error): void => { cleanup(); reject(error); };
            discovery.on("data", onData);
            discovery.once("close", onClose);
            discovery.once("error", onError);
            discovery.resume();
          })]);
        }
        const parsed: unknown = JSON.parse(body.toString("utf8"));
        const raw = (parsed as { webSocketDebuggerUrl?: unknown })?.webSocketDebuggerUrl;
        if (typeof raw !== "string" || raw.length > 256 || !/^ws:\/\/127\.0\.0\.1:9222\/devtools\/browser\/[a-zA-Z0-9-]{1,128}$/.test(raw)) {
          throw new Error("Browser CDP URL invalid.");
        }
        path = new URL(raw).pathname;
      } finally { discovery.destroy(); }
      const socket = bridge.openCdp();
      try {
        const key = randomBytes(16).toString("base64");
        const response = await readResponse(socket, `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:9222\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}\r\n\r\n`);
        const expected = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
        if (!/^HTTP\/1\.1 101\b/.test(response.headers) ||
          !/^upgrade:\s*websocket\s*$/im.test(response.headers) ||
          !/^connection:\s*.*\bupgrade\b/im.test(response.headers) ||
          !response.headers.toLowerCase().includes(`sec-websocket-accept: ${expected.toLowerCase()}\r\n`)) {
          throw new Error(`Browser CDP WebSocket upgrade invalid (${response.headers.split("\r\n", 1)[0]}).`);
        }
        if (response.body.length) socket.unshift(response.body);
        // The returned stream is paused: attach a WebSocket frame parser, then resume().
        return socket;
      } catch (error) { socket.destroy(); throw error; }
    },
    close,
  };
  return bridge;
}
