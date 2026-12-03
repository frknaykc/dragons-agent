import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer, connect, Socket } from "node:net";
import { PassThrough } from "node:stream";
import test from "node:test";
import { createBrowserStdioBridge } from "../../dist/browser-stdio-bridge.js";
import { createBrowserEgressProxy } from "../../dist/browser-egress-proxy.js";
// Container helper is shipped as .mjs outside the TypeScript application build.
// @ts-ignore JavaScript helper intentionally has no TypeScript declaration.
import { createContainerBridge } from "../../desktop/browser-container-bridge.mjs";

function frame(kind: number, id: number, data = Buffer.alloc(0)): Buffer {
  const header = Buffer.alloc(9);
  header[0] = kind;
  header.writeUInt32BE(id, 1);
  header.writeUInt32BE(data.length, 5);
  return Buffer.concat([header, data]);
}
function untilData(socket: NodeJS.EventEmitter): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    socket.once("data", resolve);
    socket.once("error", reject);
  });
}

test("a crossed CLOSE for a recently dropped stream does not tear down independent streams", () => {
  const inbound = new PassThrough();
  const outbound = new PassThrough();
  const bridge = createBrowserStdioBridge({ input: inbound, output: outbound, egressSocketPath: "/unused-egress.sock" });
  try {
    const first = bridge.openCdp(); // stream 2
    first.destroy();
    inbound.write(frame(4, 2)); // queued END can cross the local close
    inbound.write(frame(3, 2, Buffer.from("late bytes")));
    inbound.write(frame(5, 2)); // peer closed at the same time
    const second = bridge.openCdp(); // stream 4 remains usable
    assert.equal(second.destroyed, false);
    inbound.write(frame(5, 10)); // an arbitrary unknown CLOSE is still a protocol violation
    assert.equal(second.destroyed, true);
    assert.throws(() => bridge.openCdp(), /unavailable/);
  } finally { bridge.close(); inbound.destroy(); outbound.destroy(); }
});

test("container tolerates a crossed CLOSE but refuses unrelated missing stream IDs", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const sockets: Socket[] = [];
  const container = await createContainerBridge({ input, output, startBrowser: false, dialCdp: () => {
    const socket = new Socket(); sockets.push(socket); return socket;
  } });
  try {
    input.write(frame(2, 2));
    const dropped = once(sockets[0]!, "close");
    sockets[0]!.destroy();
    await dropped;
    input.write(frame(4, 2));
    input.write(frame(3, 2, Buffer.from("late bytes")));
    input.write(frame(5, 2));
    input.write(frame(2, 4));
    assert.equal(sockets.length, 2);
    input.write(frame(5, 10));
    input.write(frame(2, 6));
    assert.equal(sockets.length, 2);
  } finally { container.close(); input.destroy(); output.destroy(); }
});

// Cross-connected PassThroughs model Docker's attach stdio without a network or
// real Chromium; no test fixture opens a host CDP listener.
test("independent CDP streams forward container loopback bytes and close on abort", async () => {
  const hostToContainer = new PassThrough();
  const containerToHost = new PassThrough();
  const cdpFixture = createServer((socket) => socket.on("data", (chunk) => socket.write(chunk)));
  await new Promise<void>((resolve) => cdpFixture.listen(0, "127.0.0.1", resolve));
  const address = cdpFixture.address();
  assert.ok(address && typeof address !== "string");
  const controller = new AbortController();
  const host = createBrowserStdioBridge({ input: containerToHost, output: hostToContainer, egressSocketPath: "/unused-egress.sock", signal: controller.signal });
  const container = await createContainerBridge({ input: hostToContainer, output: containerToHost,
    startBrowser: false, dialCdp: () => connect(address.port, "127.0.0.1") });
  try {
    const a = host.openCdp();
    const b = host.openCdp();
    const first = untilData(a);
    const second = untilData(b);
    a.write("alpha");
    b.write("beta");
    assert.equal((await first).toString(), "alpha");
    assert.equal((await second).toString(), "beta");
    a.destroy();
    const more = untilData(b);
    b.write("still alive");
    assert.equal((await more).toString(), "still alive");
    controller.abort();
    assert.equal(a.destroyed, true);
    assert.equal(b.destroyed, true);
    assert.throws(() => host.openCdp(), /unavailable/);
  } finally {
    container.close();
    host.close();
    hostToContainer.destroy();
    containerToHost.destroy();
    await new Promise<void>((resolve) => cdpFixture.close(() => resolve()));
  }
});

test("CDP discovery checks loopback URL and WebSocket upgrade before returning a stream", async () => {
  const fixture = createServer((socket) => {
    let request = "";
    const onData = (chunk: Buffer): void => {
      request += chunk.toString("latin1");
      if (!request.includes("\r\n\r\n")) return;
      socket.off("data", onData);
      if (request.startsWith("GET /json/version ")) {
        const body = JSON.stringify({ webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/browser/fixture" });
        socket.end(`HTTP/1.1 200 OK\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
      } else {
        const key = /^sec-websocket-key:\s*(\S+)/im.exec(request)?.[1];
        assert.ok(key);
        const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        socket.on("data", (data) => socket.write(data));
      }
    };
    socket.on("data", onData);
  });
  await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve));
  const address = fixture.address();
  assert.ok(address && typeof address !== "string");
  const hostToContainer = new PassThrough();
  const containerToHost = new PassThrough();
  const host = createBrowserStdioBridge({ input: containerToHost, output: hostToContainer, egressSocketPath: "/unused-egress.sock" });
  const container = await createContainerBridge({ input: hostToContainer, output: containerToHost,
    startBrowser: false, dialCdp: () => connect(address.port, "127.0.0.1") });
  try {
    const socket = await host.connectCdpWebSocket();
    const response = untilData(socket);
    socket.resume();
    socket.write("frame bytes");
    assert.equal((await response).toString(), "frame bytes");
    socket.destroy();
  } finally {
    host.close(); container.close(); hostToContainer.destroy(); containerToHost.destroy();
    await new Promise<void>((resolve) => fixture.close(() => resolve()));
  }
});

test("CDP discovery refuses non-loopback browser URLs", async () => {
  const fixture = createServer((socket) => socket.once("data", () => {
    const body = JSON.stringify({ webSocketDebuggerUrl: "ws://192.0.2.1:9222/devtools/browser/fixture" });
    socket.end(`HTTP/1.1 200 OK\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  }));
  await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve));
  const address = fixture.address();
  assert.ok(address && typeof address !== "string");
  const outbound = new PassThrough();
  const inbound = new PassThrough();
  const host = createBrowserStdioBridge({ input: inbound, output: outbound, egressSocketPath: "/unused-egress.sock" });
  const container = await createContainerBridge({ input: outbound, output: inbound,
    startBrowser: false, dialCdp: () => connect(address.port, "127.0.0.1") });
  try { await assert.rejects(host.connectCdpWebSocket(), /CDP URL invalid/); }
  finally {
    host.close(); container.close(); inbound.destroy(); outbound.destroy();
    await new Promise<void>((resolve) => fixture.close(() => resolve()));
  }
});

test("container CONNECT goes through host Unix proxy, never a host TCP forwarder", { skip: process.platform === "win32" }, async () => {
  const upstream = createServer((socket) => socket.on("data", (chunk) => socket.write(chunk)));
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const address = upstream.address();
  assert.ok(address && typeof address !== "string");
  const proxy = await createBrowserEgressProxy({ allowedOrigins: ["https://allowed.example.org"],
    resolveHost: async () => [{ address: "93.184.216.34", family: 4 }],
    dial: () => connect(address.port, "127.0.0.1") });
  const hostToContainer = new PassThrough();
  const containerToHost = new PassThrough();
  const host = createBrowserStdioBridge({ input: containerToHost, output: hostToContainer, egressSocketPath: proxy.socketPath });
  const container = await createContainerBridge({ input: hostToContainer, output: containerToHost, startBrowser: false });
  try {
    const socket = connect(container.proxyPort, "127.0.0.1");
    socket.write("CONNECT allowed.example.org:443 HTTP/1.1\r\nHost: allowed.example.org:443\r\n\r\n");
    assert.match((await untilData(socket)).toString(), /200 Connection Established/);
    const received = untilData(socket);
    socket.write("hello");
    assert.equal((await received).toString(), "hello");
    socket.destroy();
    const denied = connect(container.proxyPort, "127.0.0.1");
    denied.write("CONNECT forbidden.example.org:443 HTTP/1.1\r\nHost: forbidden.example.org:443\r\n\r\n");
    assert.match((await untilData(denied)).toString(), /403 Forbidden/);
    denied.destroy();
  } finally {
    container.close(); host.close(); hostToContainer.destroy(); containerToHost.destroy();
    await proxy.close();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
});

test("oversized or malformed frames fail closed without opening a Unix socket", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  let dials = 0;
  const host = createBrowserStdioBridge({ input, output, egressSocketPath: "/unused-egress.sock",
    dialEgress: () => { dials++; throw new Error("not reached"); } });
  const invalid = Buffer.alloc(9);
  invalid[0] = 1;
  invalid.writeUInt32BE(1, 1);
  invalid.writeUInt32BE(16385, 5);
  input.write(invalid);
  assert.equal(dials, 0);
  assert.throws(() => host.openCdp(), /unavailable/);
  input.destroy(); output.destroy();
});

test("stalled attach stdout is bounded and closes the session", async () => {
  const input = new PassThrough();
  const output = new PassThrough({ highWaterMark: 1 });
  const host = createBrowserStdioBridge({ input, output, egressSocketPath: "/unused-egress.sock" });
  const cdp = host.openCdp();
  cdp.on("error", () => {});
  for (let i = 0; i < 12 && !cdp.destroyed; i++) cdp.write(Buffer.alloc(16 * 1024));
  assert.throws(() => host.openCdp(), /unavailable/);
  input.destroy(); output.destroy();
});

test("host rejects container-requested CDP and even-numbered egress IDs", async () => {
  for (const malicious of [frame(2, 2), frame(1, 2), frame(1, 0)]) {
    const input = new PassThrough();
    const output = new PassThrough();
    let dials = 0;
    const host = createBrowserStdioBridge({ input, output, egressSocketPath: "/unused-egress.sock",
      dialEgress: () => { dials++; throw new Error("not reached"); } });
    input.write(malicious);
    assert.equal(dials, 0);
    assert.throws(() => host.openCdp(), /unavailable/);
    input.destroy(); output.destroy();
  }
});
