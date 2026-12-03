import { lookup } from "node:dns/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { connect, isIP, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { publicAddress } from "./web-research.js";

/** Host-side half of a browser network boundary. The browser still MUST run in a
 * separate network namespace with no direct route to the host or Internet. A local
 * forwarder in that namespace may connect to this Unix socket only. The proxy by
 * itself does not isolate a browser, block its startup traffic, or mask screenshots.
 */
export type BrowserEgressProxyOptions = {
  allowedOrigins: readonly string[];
  resolveHost?: (hostname: string, options: { all: true }) => Promise<Array<{ address: string; family: 4 | 6 }>>;
  /** Trusted test dialer; production pins the checked address in node:net.connect. */
  dial?: (address: string, port: 443) => Socket;
};

export type BrowserEgressProxy = { socketPath: string; close(): Promise<void> };
const MAX_TUNNELS = 16;
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_TUNNEL_MS = 60_000;

function originHost(raw: string): string {
  if (typeof raw !== "string" || raw.length > 512 || /[^\x21-\x7e]/.test(raw) || raw.includes("\\")) throw new Error("Invalid browser proxy origin.");
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash ||
    url.pathname !== "/" || url.origin !== raw || !/^[a-z0-9.-]+$/.test(url.hostname) ||
    !url.hostname.includes(".") || isIP(url.hostname) ||
    /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion)$/.test(url.hostname)) {
    throw new Error("Invalid browser proxy origin.");
  }
  return url.hostname;
}

/** Create a private, bounded CONNECT-only proxy for an independently isolated browser. */
export async function createBrowserEgressProxy(options: BrowserEgressProxyOptions): Promise<BrowserEgressProxy> {
  if (process.platform === "win32") throw new Error("Browser Unix-socket proxy is unavailable on Windows.");
  if (!Array.isArray(options?.allowedOrigins) || !options.allowedOrigins.length || options.allowedOrigins.length > 16) {
    throw new Error("Browser proxy requires an explicit origin allowlist.");
  }
  const hosts = new Set(options.allowedOrigins.map(originHost));
  if (hosts.size !== options.allowedOrigins.length) throw new Error("Duplicate browser proxy origin.");
  const resolveHost = options.resolveHost ?? ((host: string, settings: { all: true }) => lookup(host, settings));
  const dial = options.dial ?? ((address: string, port: 443) => connect({ host: address, port }));
  const directory = await mkdtemp(join(tmpdir(), "b-"));
  const socketPath = join(directory, "s");
  const sockets = new Set<Socket>();
  let tunnels = 0;
  let closed = false;
  let closing: Promise<void> | undefined;
  const server = createServer((_request, response) => { response.writeHead(405).end(); });
  server.maxConnections = 64;
  server.maxHeadersCount = 16;
  server.headersTimeout = 5_000;
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("connect", (request, client, head) => {
    const refuse = (): void => { if (!client.destroyed) client.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); };
    if (closed || tunnels >= MAX_TUNNELS || head.length > 0 || request.headers["proxy-authorization"] ||
      typeof request.url !== "string" || request.url.length > 512 ||
      !/^[a-z0-9.-]+:443$/i.test(request.url)) { refuse(); return; }
    const hostname = request.url.slice(0, -4).toLowerCase();
    if (!hosts.has(hostname)) { refuse(); return; }
    tunnels++;
    let released = false;
    let upstream: Socket | undefined;
    const finish = (): void => {
      if (released) return;
      released = true;
      tunnels--;
      upstream?.destroy();
      client.destroy();
    };
    client.once("close", finish);
    client.once("error", finish);
    const timer = setTimeout(finish, MAX_TUNNEL_MS);
    client.once("close", () => clearTimeout(timer));
    void (async () => {
      try {
        const addresses = await resolveHost(hostname, { all: true });
        if (released || closed || !Array.isArray(addresses) || !addresses.length || addresses.length > 32 ||
          addresses.some((entry) => !publicAddress(entry.address) || ![4, 6].includes(entry.family))) {
          refuse(); return;
        }
        upstream = dial(addresses[0]!.address, 443);
        upstream.once("error", finish);
        upstream.once("close", finish);
        const connected = upstream;
        await new Promise<void>((resolve, reject) => {
          const cleanup = (): void => { connected.off("connect", onConnect); connected.off("error", onError); connected.off("close", onClose); };
          const onConnect = (): void => { cleanup(); resolve(); };
          const onError = (error: Error): void => { cleanup(); reject(error); };
          const onClose = (): void => { cleanup(); reject(new Error("Browser proxy upstream closed.")); };
          connected.once("connect", onConnect);
          connected.once("error", onError);
          connected.once("close", onClose);
          if (connected.readyState === "open") onConnect();
        });
        if (released || closed) { finish(); return; }
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        let bytes = 0;
        const limit = (): Transform => {
          const stream = new Transform({
            transform(chunk: Buffer, _encoding, callback) {
              bytes += chunk.length;
              if (bytes > MAX_BYTES) {
                finish();
                callback(new Error("Browser proxy byte limit exceeded."));
              } else callback(null, chunk);
            },
          });
          stream.on("error", finish);
          return stream;
        };
        client.pipe(limit()).pipe(upstream);
        upstream.pipe(limit()).pipe(client);
      } catch { refuse(); finish(); }
    })();
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(socketPath, () => { server.off("error", reject); resolve(); });
    });
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  return {
    socketPath,
    close(): Promise<void> {
      return closing ??= (async () => {
        closed = true;
        for (const socket of sockets) socket.destroy();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await rm(directory, { recursive: true, force: true });
      })();
    },
  };
}
