import { spawn } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { connect } from 'node:net';

// Run ONLY inside an independently restricted --network none container. This
// helper cannot prove Docker's isolation flags, image trust or mounted secrets.
// Container CDP is loopback-only; host receives a byte stream, never a TCP port.
const LIMIT = 16 * 1024;
const MAX_STREAMS = 16;
const MAX_TOTAL = 16 * 1024 * 1024;
const TIMEOUT = 60_000;
const OPEN_EGRESS = 1, OPEN_CDP = 2, DATA = 3, END = 4, CLOSE = 5, PAUSE = 6, RESUME = 7;

export async function createContainerBridge({ input, output, dialCdp = () => connect({ host: '127.0.0.1', port: 9222 }), startBrowser = true }) {
  if (!input || !output) throw new Error('Missing attached stdio.');
  const channels = new Map();
  const recentlyClosed = new Map();
  const rememberClosed = (id) => {
    recentlyClosed.set(id, 0);
    if (recentlyClosed.size > 64) recentlyClosed.delete(recentlyClosed.keys().next().value);
  };
  let pending = Buffer.alloc(0);
  let closed = false;
  let outputBlocked = false;
  let nextId = 1;
  let browser;
  const sources = () => { for (const channel of channels.values()) {
    if (closed || outputBlocked || channel.remotePaused) channel.socket.pause();
    else channel.socket.resume();
  } };
  const send = (kind, id, data = Buffer.alloc(0)) => {
    if (closed || data.length > LIMIT) return;
    const header = Buffer.allocUnsafe(9);
    header.writeUInt8(kind, 0);
    header.writeUInt32BE(id, 1);
    header.writeUInt32BE(data.length, 5);
    if (!output.write(data.length ? Buffer.concat([header, data]) : header)) {
      outputBlocked = true;
      sources();
    }
    if (output.writableLength > 128 * 1024) close();
  };
  const drop = (id, notify = true) => {
    const channel = channels.get(id);
    if (!channel) return;
    channels.delete(id);
    clearTimeout(channel.timer);
    channel.socket.destroy();
    if (notify) { rememberClosed(id); send(CLOSE, id); }
  };
  const add = (id, socket) => {
    const channel = { socket, sent: 0, received: 0, remotePaused: false, localPaused: false, timer: setTimeout(() => drop(id), TIMEOUT) };
    channels.set(id, channel);
    socket.pause();
    socket.on('data', (chunk) => {
      channel.sent += chunk.length;
      if (channel.sent > MAX_TOTAL || closed) { drop(id); return; }
      for (let offset = 0; offset < chunk.length && !closed; offset += LIMIT) send(DATA, id, chunk.subarray(offset, offset + LIMIT));
    });
    socket.on('end', () => { if (channels.has(id)) send(END, id); });
    socket.on('error', () => drop(id));
    socket.on('close', () => drop(id));
    socket.on('drain', () => {
      if (channel.localPaused) { channel.localPaused = false; send(RESUME, id); }
    });
    sources();
  };
  const close = () => {
    if (closed) return;
    closed = true;
    input.off('data', onData);
    input.off('end', close);
    input.off('error', close);
    output.off('error', close);
    output.off('close', close);
    output.off('drain', onDrain);
    for (const id of channels.keys()) drop(id, false);
    pending = Buffer.alloc(0);
    proxy.close();
    browser?.kill('SIGKILL');
    if (input === process.stdin) process.stdin.pause();
  };
  const handle = (kind, id, payload) => {
    if (!id || (kind !== DATA && payload.length) || kind < OPEN_EGRESS || kind > RESUME || kind === OPEN_EGRESS) { close(); return; }
    if (kind === OPEN_CDP) {
      if (id % 2 !== 0 || channels.has(id) || channels.size >= MAX_STREAMS) { close(); return; }
      let socket;
      try { socket = dialCdp(); } catch { send(CLOSE, id); return; }
      add(id, socket);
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
      close(); return;
    }
    if (kind === DATA) {
      if (!payload.length || (channel.received += payload.length) > MAX_TOTAL || channel.socket.writableLength > 64 * 1024) { close(); return; }
      if (!channel.socket.write(payload) && !channel.localPaused) { channel.localPaused = true; send(PAUSE, id); }
    } else if (kind === END) channel.socket.end();
    else if (kind === CLOSE) drop(id, false);
    else if (kind === PAUSE) { channel.remotePaused = true; sources(); }
    else if (kind === RESUME) { channel.remotePaused = false; sources(); }
  };
  const onData = (chunk) => {
    for (let offset = 0; offset < chunk.length && !closed; offset += LIMIT) {
      pending = Buffer.concat([pending, chunk.subarray(offset, offset + LIMIT)]);
      while (pending.length >= 9 && !closed) {
        const length = pending.readUInt32BE(5);
        if (length > LIMIT) { close(); return; }
        if (pending.length < 9 + length) break;
        const kind = pending[0];
        const id = pending.readUInt32BE(1);
        const payload = pending.subarray(9, 9 + length);
        pending = pending.subarray(9 + length);
        handle(kind, id, payload);
      }
    }
  };
  const onDrain = () => { outputBlocked = false; sources(); };
  const proxy = createHttpServer((_req, response) => { response.writeHead(405).end(); });
  proxy.maxConnections = 32;
  proxy.maxHeadersCount = 16;
  proxy.headersTimeout = 5_000;
  proxy.on('connect', (request, socket, head) => {
    if (closed || channels.size >= MAX_STREAMS || nextId > 0xfffffffd || head.length > LIMIT ||
      request.headers['proxy-authorization'] || !/^[a-z0-9.-]+:443$/i.test(request.url ?? '') || request.url.length > 512) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    const id = nextId;
    nextId += 2;
    add(id, socket);
    send(OPEN_EGRESS, id);
    send(DATA, id, Buffer.from(`CONNECT ${request.url} HTTP/1.1\r\nHost: ${request.url}\r\n\r\n`));
    if (head.length) send(DATA, id, head);
  });
  input.on('data', onData);
  input.once('end', close);
  input.once('error', close);
  output.once('error', close);
  output.once('close', close);
  output.on('drain', onDrain);
  try {
    await new Promise((resolve, reject) => {
      proxy.once('error', reject);
      proxy.listen(0, '127.0.0.1', () => { proxy.off('error', reject); resolve(); });
    });
    const address = proxy.address();
    if (!address || typeof address === 'string') throw new Error('Browser proxy must bind container loopback.');
    if (startBrowser) {
      // The *trusted launcher* must provision /tmp as private tmpfs on read-only root.
      // No user-controlled executable, flags, arguments or host mounts are accepted.
      browser = spawn('/usr/bin/chromium', [
        '--headless=new', '--no-first-run', '--no-default-browser-check',
        '--disable-background-networking', '--disable-component-update', '--disable-sync',
        '--disable-extensions', '--disable-gpu', '--disable-features=MediaRouter', '--disable-quic',
        '--renderer-process-limit=2', '--num-raster-threads=2',
        '--user-data-dir=/tmp/dragons-browser-profile', '--remote-debugging-address=127.0.0.1',
        '--remote-debugging-port=9222', `--proxy-server=http://127.0.0.1:${address.port}`,
        '--proxy-bypass-list=<-loopback>', 'about:blank',
      ], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin', HOME: '/tmp', TMPDIR: '/tmp' } });
      browser.once('error', close);
      browser.once('exit', close);
    }
    return { proxyPort: address.port, close };
  } catch (error) {
    close();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  createContainerBridge({ input: process.stdin, output: process.stdout }).catch(() => { process.exitCode = 1; });
}
