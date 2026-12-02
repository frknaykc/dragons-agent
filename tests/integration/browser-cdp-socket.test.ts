import assert from "node:assert/strict";
import { Duplex } from "node:stream";
import test from "node:test";
import { BrowserCdpSocket } from "../../dist/browser-cdp-socket.js";

function fixture() {
  const writes: Buffer[] = [];
  const pipe = new Duplex({ read() {}, write(data: Buffer, _enc, callback) { writes.push(Buffer.from(data)); callback(); } });
  const messages: string[] = [];
  let closed = 0;
  const socket = new BrowserCdpSocket(pipe, (text) => messages.push(text), () => { closed++; });
  const server = (opcode: number, body: Buffer, fin = true): Buffer => {
    const header = Buffer.alloc(body.length < 126 ? 2 : 4);
    header[0] = opcode | (fin ? 128 : 0);
    if (header.length === 2) header[1] = body.length;
    else { header[1] = 126; header.writeUInt16BE(body.length, 2); }
    return Buffer.concat([header, body]);
  };
  return { socket, pipe, writes, messages, server, get closed() { return closed; } };
}
test("client masks outbound frames, parses split/coalesced fragmented inbound text and pong", async () => {
  const f = fixture();
  f.socket.send('{"id":1}');
  const sent = f.writes[0]!;
  assert.equal(sent[0], 0x81);
  assert.equal(sent[1]! & 128, 128);
  assert.notEqual(sent.subarray(6).toString(), '{"id":1}');
  assert.equal(Buffer.from(sent.subarray(6).map((v, i) => v ^ sent[2 + i % 4]!)).toString(), '{"id":1}');
  const combined = Buffer.concat([f.server(1, Buffer.from('{"id":'), false), f.server(0, Buffer.from('2}')), f.server(9, Buffer.from('ping'))]);
  f.pipe.push(combined.subarray(0, 3)); f.pipe.push(combined.subarray(3));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(f.messages, ['{"id":2}']);
  const pong = f.writes[1]!;
  assert.equal(pong[0], 0x8a);
  assert.equal(pong[1]! & 128, 128);
  f.socket.close();
  assert.equal(f.closed, 1);
});
test("malformed, oversized, masked, binary and invalid UTF-8 server frames fail closed", async () => {
  for (const frame of [
    Buffer.from([0x81, 0x80, 0, 0, 0, 0]),
    Buffer.from([0x82, 0]),
    Buffer.from([0x81, 0x7f, 0, 0, 0, 0, 0, 4, 0, 1]),
    Buffer.from([0x81, 0x02, 0xc3, 0x28]),
    Buffer.from([0x09, 0x00]),
  ]) {
    const f = fixture();
    f.pipe.push(frame);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(f.closed, 1);
    assert.deepEqual(f.messages, []);
    assert.throws(() => f.socket.send('{}'), /closed/);
  }
});
test("a server close and transport failure dispose once", () => {
  const f = fixture();
  f.pipe.push(f.server(8, Buffer.alloc(0)));
  f.socket.close();
  assert.equal(f.closed, 1);
  assert.equal(f.pipe.destroyed, true);
});
