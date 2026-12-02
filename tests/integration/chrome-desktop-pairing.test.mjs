import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { connect, createServer } from 'node:net';
import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm, symlink, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { startChromePairing, verifyChromePeer } from '../../desktop/chrome-pairing.mjs';

async function fixture(t, verify = async () => true) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dp-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const ctl = new AbortController();
  const p = await startChromePairing({ root, signal: ctl.signal, verify });
  t.after(() => ctl.abort());
  const key = Buffer.from(p.ticket, 'hex');
  const path = join(root, 'dg-' + createHash('sha256').update(key).digest('hex').slice(0, 16));
  return { key, path, p, ctl };
}
const mac = { skip: process.platform !== 'darwin', timeout: 10000 };
test('the native verifier checks the connected process signature, not the executable name or uid', { ...mac, skip: process.platform !== 'darwin' || process.arch !== 'arm64' }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dp-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  execFileSync('/usr/bin/xcrun', ['clang', '-fobjc-arc', '-DDESKTOP_VERIFIER', 'desktop/native-browser/chrome-pair.m', '-framework', 'Security', '-framework', 'Foundation', '-o', join(root, 'verify-peer')]);
  const path = join(root, 's'), expected = join(root, 'read-review-helper');
  const server = createServer(); await new Promise(resolve => server.listen(path, resolve));
  t.after(() => server.close());
  for (const [image, allowed] of [[process.execPath, true], ['/bin/ls', false]]) {
    await symlink(image, expected);
    const result = new Promise(resolve => server.once('connection', async socket => {
      try { resolve(await verifyChromePeer(root, socket, AbortSignal.timeout(5000))); } finally { socket.destroy(); }
    }));
    const client = connect(path); try { assert.equal(await result, allowed); } finally { client.destroy(); }
    await unlink(expected);
  }
});
for (const mode of ['valid', 'wrong proof', 'wrong process', 'cancel']) {
  test(`one-shot Desktop pairing: ${mode}`, mac, async t => {
    const { key, path, p, ctl } = await fixture(t, async () => mode !== 'wrong process');
    if (mode === 'cancel') { ctl.abort(); assert.equal(await p.done, false); return; }
    const client = connect(path); client.on('error', () => {});
    const nonce = randomBytes(32), proof = tag => createHmac('sha256', key).update(tag).update(nonce).digest();
    if (mode !== 'wrong process') client.write(nonce);
    const chunks = [];
    for await (const chunk of client) {
      chunks.push(chunk);
      if (Buffer.concat(chunks).length === 32) {
        assert.deepEqual(Buffer.concat(chunks), proof('D'));
        client.write(mode === 'wrong proof' ? Buffer.alloc(32) : proof('C'));
      }
    }
    assert.equal(await p.done, mode === 'valid');
    assert.equal(Buffer.concat(chunks).length, mode === 'valid' ? 33 : mode === 'wrong process' ? 0 : 32);
  });
}
