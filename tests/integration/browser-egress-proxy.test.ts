import assert from "node:assert/strict";
import { request } from "node:http";
import { createServer, connect, type Socket } from "node:net";
import test from "node:test";
import { createBrowserEgressProxy } from "../../dist/browser-egress-proxy.js";

function connectProxy(path: string, destination: string): Promise<{ status: number; socket: Socket }> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: path, method: "CONNECT", path: destination });
    req.on("connect", (response, socket) => resolve({ status: response.statusCode ?? 0, socket }));
    req.on("error", reject);
    req.end();
  });
}

test("browser proxy refuses unlisted and private destinations before dialing", { skip: process.platform === "win32" }, async () => {
  let dials = 0;
  const proxy = await createBrowserEgressProxy({ allowedOrigins: ["https://allowed.example.org"],
    resolveHost: async () => [{ address: "127.0.0.1", family: 4 }],
    dial: () => { dials += 1; throw new Error("must not dial"); },
  });
  try {
    assert.match(proxy.socketPath, /\/b-[^/]{6}\/s$/);
    for (const target of ["unlisted.example.org:443", "127.0.0.1:443", "allowed.example.org:80", "allowed.example.org:443@evil.example.org:443", "[::1]:443", "allowed.example.org:443"]) {
      const response = await connectProxy(proxy.socketPath, target);
      assert.equal(response.status, 403, target);
      response.socket.destroy();
    }
    assert.equal(dials, 0);
  } finally { await proxy.close(); }
});

test("browser proxy pins a public DNS answer for a bounded CONNECT tunnel", { skip: process.platform === "win32" }, async () => {
  const fixture = createServer((socket) => { socket.on("data", (data) => socket.write(data)); });
  await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve));
  const address = fixture.address();
  assert.ok(address && typeof address !== "string");
  const dialed: string[] = [];
  const proxy = await createBrowserEgressProxy({ allowedOrigins: ["https://allowed.example.org"],
    resolveHost: async () => [{ address: "93.184.216.34", family: 4 }],
    dial: (pinned) => { dialed.push(pinned); return connect(address.port, "127.0.0.1"); },
  });
  try {
    const response = await connectProxy(proxy.socketPath, "allowed.example.org:443");
    assert.equal(response.status, 200);
    assert.deepEqual(dialed, ["93.184.216.34"]);
    const data = new Promise<string>((resolve) => response.socket.once("data", (value: Buffer) => resolve(value.toString())));
    response.socket.write("fixture");
    assert.equal(await data, "fixture");
    response.socket.destroy();
  } finally {
    await proxy.close();
    await new Promise<void>((resolve) => fixture.close(() => resolve()));
  }
});
