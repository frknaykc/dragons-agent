import assert from "node:assert/strict";
import test from "node:test";
import { createOwnedComputerDriver, OWNED_APPLICATION } from "../../dist/desktop/owned-computer-driver.js";

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
function fixture() {
  const frame = { url: "file:///dragons/index.html" };
  const otherFrame = { url: frame.url };
  let destroyed = false;
  let reply: ((sender: { sender: typeof contents; senderFrame: typeof frame }, value: unknown) => void) | undefined;
  let outbound: ((message: { id: string; action: string; revision?: string; windowId: string }) => void) | undefined;
  const captures: unknown[] = [];
  const contents = {
    mainFrame: frame,
    isDestroyed: () => destroyed,
    send(_channel: string, message: unknown) { outbound?.(message as { id: string; action: string; revision?: string; windowId: string }); },
    async capturePage(rect: { x: number; y: number; width: number; height: number }) {
      captures.push(rect);
      return { toPNG: () => png };
    },
  };
  const window = { webContents: contents, isDestroyed: () => destroyed,
    getContentBounds: () => ({ width: 1040, height: 760 }), getTitle: () => "Dragons Agent" };
  const owned = createOwnedComputerDriver(frame.url, {
    window: () => window,
    onReply(handler) { reply = handler; return () => { reply = undefined; }; },
  });
  const sender = { sender: contents, senderFrame: frame };
  const respond = (message: unknown, from = sender) => reply?.(from, message);
  const element = { id: "kanban-refresh", role: "AXButton", label: "Refresh board", x: 12, y: 130,
    width: 100, height: 32, editable: false, protected: false };
  return { owned, frame, otherFrame, sender, contents, window, element, captures, respond,
    listen(callback: typeof outbound) { outbound = callback; }, closeWindow() { destroyed = true; } };
}

test("exposes only the owned button metadata without ever acquiring pixels", async () => {
  const f = fixture();
  const signal = new AbortController().signal;
  const [window] = await f.owned.driver.listWindows(signal);
  assert.equal(window.applicationId, OWNED_APPLICATION);
  f.listen((message) => f.respond({ id: message.id, ok: true, revision: "owned-1", element: f.element }));
  const snapshot = await f.owned.driver.capture(window.id, signal);
  assert.deepEqual(snapshot.elements, [f.element]);
  assert.equal(Object.hasOwn(snapshot, "png"), false);
  assert.deepEqual(f.captures, []);
  await assert.rejects(f.owned.driver.capture("other-window", signal));
  await assert.rejects(f.owned.driver.typeText({ windowId: window.id, revision: "owned-1", elementId: f.element.id, text: "hi" }, signal));
  f.owned.close();
});

test("single-use authorization pins top frame, target and revision; abort and close deny", async () => {
  const f = fixture();
  const signal = new AbortController();
  const [window] = await f.owned.driver.listWindows(signal.signal);
  f.listen((message) => {
    if (message.action !== "click") return;
    const request = { id: message.id, revision: message.revision, windowId: message.windowId, elementId: "kanban-refresh" };
    assert.equal(f.owned.authorize({ sender: f.contents, senderFrame: f.otherFrame }, request), false);
    assert.equal(f.owned.authorize(f.sender, { ...request, revision: "stale" }), false);
    assert.equal(f.owned.authorize(f.sender, { ...request, elementId: "allow" }), false);
    assert.equal(f.owned.authorize(f.sender, request), true);
    assert.equal(f.owned.authorize(f.sender, request), false);
    f.respond({ id: message.id, ok: true });
  });
  await f.owned.driver.click({ windowId: window.id, revision: "owned-1", elementId: "kanban-refresh" }, signal.signal);
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(f.owned.driver.click({ windowId: window.id, revision: "owned-1", elementId: "kanban-refresh" }, aborted.signal));
  f.closeWindow();
  await assert.rejects(f.owned.driver.listWindows(signal.signal));
  f.owned.close();
});

test("inspection rejects a view that changed between metadata replies", async () => {
  const f = fixture();
  const [window] = await f.owned.driver.listWindows(new AbortController().signal);
  let captures = 0;
  f.listen((message) => {
    captures++;
    f.respond({ id: message.id, ok: true, revision: captures === 1 ? "owned-1" : "owned-2", element: f.element });
  });
  await assert.rejects(f.owned.driver.capture(window.id, new AbortController().signal), /Unsafe or stale capture/);
  assert.equal(captures, 2);
  f.owned.close();
});

test("fragment routing preserves owned-window capture and single-use click authority", async () => {
  const f = fixture();
  const signal = new AbortController().signal;
  f.frame.url += "#/";
  f.listen((message) => {
    if (message.action === "click") {
      const request = { id: message.id, revision: message.revision, windowId: message.windowId, elementId: "kanban-refresh" };
      assert.equal(f.owned.authorize({ sender: f.contents, senderFrame: f.otherFrame }, request), false);
      assert.equal(f.owned.authorize(f.sender, request), true);
      assert.equal(f.owned.authorize(f.sender, request), false);
    }
    f.respond({ id: message.id, ok: true, revision: "owned-1", element: f.element });
  });
  const snapshot = await f.owned.driver.capture(f.owned.windowId, signal);
  await f.owned.driver.click({ windowId: f.owned.windowId, revision: snapshot.revision, elementId: "kanban-refresh" }, signal);
  f.owned.close();
});

for (const url of ["file:///dragons/index.html?query=1#/", "file:///dragons/other.html#/", "https://example.invalid/#/"]) {
  test(`owned-window authority rejects non-fragment URL change: ${url}`, async () => {
    const f = fixture();
    f.frame.url = url;
    await assert.rejects(f.owned.driver.listWindows(new AbortController().signal));
    assert.equal(f.owned.authorize(f.sender, {}), false);
    f.owned.close();
  });
}

test("invalid renderer metadata and consent cancellation fail closed", async () => {
  const f = fixture();
  const signal = new AbortController();
  const [window] = await f.owned.driver.listWindows(signal.signal);
  f.listen((message) => f.respond({ id: message.id, ok: true, revision: "owned-1",
    element: { ...f.element, label: "Login" } }));
  await assert.rejects(f.owned.driver.capture(window.id, signal.signal));
  f.owned.setConsent(async () => { signal.abort(); return true; });
  assert.equal(await f.owned.consent({ action: "list" }, signal.signal), false);
  f.owned.close();
});
