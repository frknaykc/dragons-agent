import assert from "node:assert/strict";
import { Duplex } from "node:stream";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createIsolatedBrowserDriver } from "../../dist/isolated-browser-driver.js";

const ENDPOINT = "ws://127.0.0.1:9222/devtools/browser/owned-process";
const SITE = "https://allowed.example.org/page";
type Command = { id: number; method: string; params: Record<string, unknown>; sessionId?: string };
class FakeCdp extends Duplex {
  readonly commands: Command[] = [];
  url = "about:blank";
  target: Record<string, unknown> = { tagName: "a", label: "Read more", href: "https://allowed.example.org/next", hasForm: false, hasSensitiveFields: false, disabled: false };
  changed = false;
  actionCount = 0;
  badResponse = false;
  readyChecks = 0;
  readyAfter = 0;
  screenshotData = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]).toString("base64");
  _read(): void { /* responses are pushed below */ }
  _write(data: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    try {
      const header = data[1]! & 127;
      const offset = header === 126 ? 8 : header === 127 ? 14 : 6;
      const length = header === 126 ? data.readUInt16BE(2) : header === 127 ? Number(data.readBigUInt64BE(2)) : header;
      const mask = data.subarray(offset - 4, offset);
      const decoded = Buffer.from(data.subarray(offset, offset + length).map((v, i) => v ^ mask[i % 4]!));
      const command = JSON.parse(decoded.toString()) as Command;
      this.commands.push(command);
      let result: Record<string, unknown> = {};
      switch (command.method) {
        case "Target.createBrowserContext": result = { browserContextId: "fresh-context" }; break;
        case "Target.createTarget": result = { targetId: "page-1" }; break;
        case "Target.attachToTarget": result = { sessionId: "session-1" }; break;
        case "Page.navigate": this.url = command.params.url as string; result = { frameId: "frame-1" }; break;
        case "Page.getFrameTree": result = { frameTree: { frame: { id: "frame-1", url: this.url } } }; break;
        case "Page.captureScreenshot": result = { data: this.screenshotData }; break;
        case "Page.createIsolatedWorld": result = { executionContextId: 4 }; break;
        case "Runtime.evaluate": {
          const script = command.params.expression as string;
          let value: unknown;
          if (script.includes('document.readyState === "complete"')) value = ++this.readyChecks > this.readyAfter;
          else if (script.includes("createTreeWalker")) value = "Visible text";
          else if (script.includes("const before =")) {
            value = !this.changed;
            if (value) this.actionCount++;
          } else value = this.target;
          result = { result: { type: typeof value, value } };
          break;
        }
      }
      queueMicrotask(() => {
        if (this.badResponse) { this.push(Buffer.from([0x81, 0x02, 0xc3, 0x28])); return; }
        const response = Buffer.from(JSON.stringify({ id: command.id, result }));
        const prefix = response.length < 126 ? Buffer.from([0x81, response.length]) : Buffer.from([0x81, 126, response.length >> 8, response.length & 255]);
        this.push(Buffer.concat([prefix, response]));
      });
      done();
    } catch (error) { done(error as Error); }
  }
}
function fixture(ownsEndpoint = () => true, allowUnmaskedScreenshots = false) {
  const sockets: FakeCdp[] = [];
  const driver = createIsolatedBrowserDriver({ ownsEndpoint, allowUnmaskedScreenshots, connectCdpWebSocket: async () => {
    const socket = new FakeCdp(); sockets.push(socket); return socket;
  }, resolveAddresses: async () => ["93.184.216.34"] });
  return { driver, sockets };
}
const config = (signal = new AbortController().signal, authorizeRequest = (url: string) => url.startsWith("https://allowed.example.org/")) => ({ endpoint: ENDPOINT, signal, authorizeRequest });
test("requires owned bridge endpoint before opening a private context and page target", async () => {
  assert.throws(() => createIsolatedBrowserDriver({} as never), /attestation/);
  const denied = fixture(() => false);
  await assert.rejects(denied.driver.open(config()), /not owned/);
  await assert.rejects(denied.driver.open({ ...config(), endpoint: "ws://localhost:9222/devtools/browser/no" }), /Untrusted/);
  assert.equal(denied.sockets.length, 0);
  const f = fixture();
  const s = await f.driver.open(config());
  assert.deepEqual(f.sockets[0]!.commands.map(c => c.method), ["Target.createBrowserContext", "Target.createTarget", "Target.attachToTarget", "Page.enable"]);
  assert.equal(f.sockets[0]!.commands[1]!.params.browserContextId, "fresh-context");
  await s.close();
  assert.equal(f.sockets[0]!.commands.at(-1)!.method, "Target.disposeBrowserContext");
  assert.equal(f.sockets[0]!.destroyed, true);
});
test("a disconnected CDP stream still permits idempotent session cleanup", async () => {
  const f = fixture();
  const session = await f.driver.open(config());
  const socket = f.sockets[0]!;
  socket.destroy();
  await session.close();
  await session.close();
  assert.equal(socket.destroyed, true);
});

test("navigation preauthorizes destination and read uses fixed isolated-world script", async () => {
  const f = fixture(); const s = await f.driver.open(config()); const socket = f.sockets[0]!;
  await assert.rejects(s.navigate("https://blocked.example.org/private", new AbortController().signal), /denied/);
  assert.equal(socket.commands.some(c => c.method === "Page.navigate"), false);
  assert.equal((await s.navigate(SITE, new AbortController().signal)).url, SITE);
  assert.deepEqual(await s.read(new AbortController().signal), { url: SITE, text: "Visible text" });
  const evaluation = socket.commands.find(c => c.method === "Runtime.evaluate")!;
  assert.equal(evaluation.sessionId, "session-1");
  assert.equal(evaluation.params.contextId, 4);
  assert.equal(socket.commands.some(c => c.method === "Page.createIsolatedWorld"), true);
  await assert.rejects(s.screenshot(new AbortController().signal), /unavailable/);
  await s.close();
});
test("navigation waits for a completed document before exposing it to subsequent actions", async () => {
  const f = fixture(); const session = await f.driver.open(config()); const socket = f.sockets[0]!;
  socket.readyAfter = 2;
  assert.equal((await session.navigate(SITE, new AbortController().signal)).url, SITE);
  assert.equal(socket.readyChecks, 3);
  assert.deepEqual(await session.read(new AbortController().signal), { url: SITE, text: "Visible text" });
  await session.close();
});

test("unmasked screenshots require a trusted opt-in, a permitted page, and a bounded PNG", async () => {
  const f = fixture(() => true, true);
  const session = await f.driver.open(config());
  const socket = f.sockets[0]!;
  await session.navigate(SITE, new AbortController().signal);
  const capture = await session.screenshot(new AbortController().signal);
  assert.equal(capture.url, SITE);
  assert.deepEqual(capture.png, Buffer.from(socket.screenshotData, "base64"));
  assert.equal(socket.commands.find(command => command.method === "Page.captureScreenshot")?.sessionId, "session-1");
  assert.deepEqual(socket.commands.find(command => command.method === "Page.captureScreenshot")?.params,
    { format: "png", captureBeyondViewport: false });
  socket.screenshotData = "not-base64";
  await assert.rejects(session.screenshot(new AbortController().signal), /Invalid browser screenshot/);
  socket.screenshotData = Buffer.from("not a PNG").toString("base64");
  await assert.rejects(session.screenshot(new AbortController().signal), /Invalid browser screenshot/);
  socket.url = "https://blocked.example.org/";
  const count = socket.commands.filter(command => command.method === "Page.captureScreenshot").length;
  await assert.rejects(session.screenshot(new AbortController().signal), /denied/);
  assert.equal(socket.commands.filter(command => command.method === "Page.captureScreenshot").length, count);
  await session.close();
});

test("click/fill accept and recheck the same unique element in the fixed action script", async () => {
  const f = fixture(); const s = await f.driver.open(config()); const socket = f.sockets[0]!;
  await s.navigate(SITE, new AbortController().signal);
  let called = 0;
  const accept = () => { called++; return true; };
  assert.equal((await s.click("a.more", accept, new AbortController().signal)).accepted, true);
  assert.equal(socket.actionCount, 1);
  socket.changed = true;
  assert.equal((await s.click("a.more", accept, new AbortController().signal)).accepted, false);
  assert.equal(socket.actionCount, 1);
  socket.changed = false;
  socket.target = { tagName: "input", type: "text", label: "Search", hasForm: false, hasSensitiveFields: false, disabled: false } as Record<string, unknown>;
  assert.equal((await s.fill("#query", "hello", accept, new AbortController().signal)).accepted, true);
  assert.equal(socket.actionCount, 2);
  assert.ok(socket.commands.filter(c => c.method === "Runtime.evaluate").every(c => !String(c.params.expression).includes("window.eval(")));
  assert.equal(called, 3);
  await s.close();
});
test("sensitive fields, off-origin links, denied accept and cancellation do not act", async () => {
  const controller = new AbortController(); const f = fixture(); const s = await f.driver.open(config(controller.signal)); const socket = f.sockets[0]!;
  await s.navigate(SITE, new AbortController().signal);
  socket.target = { tagName: "input", type: "password", label: "Password", hasForm: false, hasSensitiveFields: false, disabled: false } as Record<string, unknown>;
  assert.equal((await s.fill("#field", "hello", () => true, new AbortController().signal)).accepted, false);
  socket.target = { tagName: "a", label: "Other", href: "https://blocked.example.org/", hasForm: false, hasSensitiveFields: false, disabled: false };
  await assert.rejects(s.click("a", () => true, new AbortController().signal), /denied/);
  socket.target.href = "https://allowed.example.org/next";
  assert.equal((await s.click("a", () => false, new AbortController().signal)).accepted, false);
  socket.target = { tagName: "button", label: "Submit", hasForm: true, hasSensitiveFields: false, disabled: false };
  assert.equal((await s.click("button", () => true, new AbortController().signal)).accepted, false);
  socket.target = { tagName: "button", label: "Disabled", hasForm: false, hasSensitiveFields: false, disabled: true };
  assert.equal((await s.click("button", () => true, new AbortController().signal)).accepted, false);
  assert.equal(socket.actionCount, 0);
  controller.abort();
  await assert.rejects(s.read(new AbortController().signal), /closed/);
  assert.equal(socket.destroyed, true);
});
test("abort rejects a pending bridge connection and destroys its late socket", async () => {
  const controller = new AbortController();
  let provide!: (socket: Duplex) => void;
  const driver = createIsolatedBrowserDriver({ ownsEndpoint: () => true,
    connectCdpWebSocket: () => new Promise(resolve => { provide = resolve; }) });
  const opening = driver.open(config(controller.signal));
  await Promise.resolve();
  controller.abort();
  await assert.rejects(opening, /closed/);
  const socket = new FakeCdp();
  provide(socket);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(socket.destroyed, true);
});

test("fixed click expression executes once only while inspected DOM fingerprint remains identical", async () => {
  const f = fixture(); const s = await f.driver.open(config());
  await s.navigate(SITE, new AbortController().signal);
  await s.click("a.more", () => true, new AbortController().signal);
  const script = f.sockets[0]!.commands.filter(c => c.method === "Runtime.evaluate").at(-1)!.params.expression as string;
  let clicks = 0;
  const doc: { querySelectorAll: (selector: string) => unknown[]; querySelector: (selector: string) => unknown } = {
    querySelectorAll: (selector) => selector === "iframe,frame" ? [] : [element],
    querySelector: () => element,
  };
  const element = {
    isConnected: true, tagName: "A", textContent: "Read more", id: "", href: "https://allowed.example.org/next",
    getRootNode: () => doc, getAttribute: (key: string) => key === "href" ? "/next" : null,
    closest: () => null, click: () => { clicks++; },
  };
  const observed = runInNewContext(script.replace("if (!before ||", "return {before, expected}; if (!before ||"), { document: doc }, { timeout: 100 }) as { before: unknown; expected: unknown };
  assert.deepEqual(JSON.parse(JSON.stringify(observed.before)), JSON.parse(JSON.stringify(observed.expected)));
  assert.equal(runInNewContext(script, { document: doc }, { timeout: 100 }), true);
  assert.equal(clicks, 1);
  element.href = "https://blocked.example.org/";
  assert.equal(runInNewContext(script, { document: doc }, { timeout: 100 }), false);
  assert.equal(clicks, 1);
  await s.close();
});

test("malformed wire responses fail closed without leaking content", async () => {
  const f = fixture(); const s = await f.driver.open(config());
  f.sockets[0]!.badResponse = true;
  await assert.rejects(s.navigate(SITE, new AbortController().signal), /closed/);
  assert.equal(f.sockets[0]!.destroyed, true);
});
