import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test from "node:test";
import { receiveTabSelection } from "../../desktop/native-browser/selection-port.mjs";

const origin = "https://www.iana.org";
const selection = { type: "selection", browser: "chrome", tabId: 0, origin };
function frame(message) {
  const body = Buffer.from(JSON.stringify(message));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  return Buffer.concat([header, body]);
}
function open() {
  const input = new PassThrough();
  const seen = [];
  const controller = new AbortController();
  const finished = receiveTabSelection(input, { browser: "chrome", allowedOrigins: [origin], signal: controller.signal }, (v) => seen.push(v));
  return { input, seen, controller, finished };
}

test("one framed selection can be fragmented; explicit revocation or EOF clears status", async () => {
  for (const revoke of [false, true]) {
    const { input, seen, finished } = open();
    const data = frame(selection);
    for (const byte of data) input.write(Buffer.from([byte]));
    input.end(revoke ? frame({ type: "revoked" }) : undefined);
    await finished;
    assert.deepEqual(seen, [{ browser: "chrome", tabId: 0, origin }, null]);
  }
});

test("browser label and origin must match trusted policy, malformed frames never carry authority", async () => {
  for (const message of [{ ...selection, browser: "firefox" }, { ...selection, origin: `${origin}/private` }, { ...selection, tabId: -1 }, { ...selection, path: "/" }, { type: "execute" }]) {
    const { input, seen, finished } = open();
    input.end(frame(message));
    await assert.rejects(finished, /Invalid native browser port/);
    assert.deepEqual(seen, []);
  }
  for (const bytes of [Buffer.from([255,255,255,255]), Buffer.from([1,0,0]), Buffer.from([0,0,0,0]), frame(selection).subarray(0, 10)]) {
    const { input, seen, finished } = open();
    input.end(bytes);
    await assert.rejects(finished, /Invalid native browser port/);
    assert.deepEqual(seen, []);
  }
});

test("a second selection closes the port; host abort revokes an idle selection", async () => {
  const first = open();
  first.input.end(Buffer.concat([frame(selection), frame(selection)]));
  await assert.rejects(first.finished, /Invalid native browser port/);
  assert.equal(first.seen.at(-1), null);
  const next = open();
  next.input.write(frame(selection));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(next.seen[0].origin, origin);
  next.controller.abort();
  await next.finished;
  assert.equal(next.seen.at(-1), null);
  assert.equal(next.input.destroyed, true);
});
