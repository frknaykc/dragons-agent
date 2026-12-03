import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createTabExchange } from '../../desktop/mac-tab-control.mjs';

async function fixture(t, verify, serve) {
  const dir = await mkdtemp(join(tmpdir(), 'dg-t-')), path = join(dir, 's');
  // Darwin's sockaddr_un is only 104 bytes. Relative paths keep long TMPDIRs valid.
  const { relative } = await import('node:path');
  const short = Buffer.byteLength(path) < 100 ? path : relative(process.cwd(), path);
  if (Buffer.byteLength(short) > 100) { await rm(dir, { recursive: true }); throw Error('Fixture socket path too long'); }
  t.after(() => rm(dir, { recursive: true, force: true }));
  return createTabExchange({ path: short, verify, launch: async () => {
    const peer = connect(short); peer.on('error', () => {}); serve(peer);
  } });
}
const request = JSON.stringify({ op: 'list', origin: 'https://example.org' });
function frame(text) { const bytes = Buffer.from(text), n = Buffer.alloc(4); n.writeUInt32LE(bytes.length); return Buffer.concat([n, bytes]); }

test('verified single-use socket carries one request and accepts a fragmented reply', async t => {
  let seen; const exchange = await fixture(t, async () => true, peer => peer.once('data', data => {
    seen = data; const reply = frame('{"tabs":[]}'); peer.write(reply.subarray(0, 2)); peer.end(reply.subarray(2));
  }));
  assert.equal(await exchange(request, new AbortController().signal), '{"tabs":[]}');
  assert.deepEqual(seen, frame(request));
});
test('unverified peer receives no request; cancellation during peer verification wins', async t => {
  const stop = new AbortController(); let bytes = 0, checks = 0;
  const exchange = await fixture(t, async () => { checks++; stop.abort(); return true; }, peer => peer.on('data', b => { bytes += b.length; }));
  await assert.rejects(exchange(request, stop.signal)); assert.equal(bytes, 0); assert.equal(checks, 1);
});
test('oversized and trailing native frames cannot become observations', async t => {
  for (const bytes of [Buffer.from([1, 0, 2, 0]), Buffer.concat([frame('{}'), Buffer.from('x')])]) {
    const exchange = await fixture(t, async () => true, peer => peer.once('data', () => peer.end(bytes)));
    await assert.rejects(exchange(request, new AbortController().signal));
  }
});
