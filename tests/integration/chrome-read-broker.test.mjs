import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { chmod, copyFile, link, lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import { createChromeReadBroker } from '../../desktop/chrome-read-broker.mjs';
import { stageReviewHelper } from '../../scripts/stage-review-helper.mjs';

const mac = { skip: process.platform !== 'darwin' || process.arch !== 'arm64', timeout: 20000 };
const origin = 'https://www.iana.org';
const signal = () => new AbortController().signal;
function frame(m) {
  const b = Buffer.from(JSON.stringify(m)), head = Buffer.alloc(4); head.writeUInt32LE(b.length); return Buffer.concat([head, b]);
}
function readFrames(stream, cb) {
  let b = Buffer.alloc(0);
  stream.on('data', chunk => {
    b = Buffer.concat([b, chunk]);
    while (b.length >= 4 && b.length >= 4 + b.readUInt32LE()) {
      const end = 4 + b.readUInt32LE(); cb(JSON.parse(b.subarray(4, end))); b = b.subarray(end);
    }
  });
}
async function fixture(t) {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'cr-')));
  const directory = join(parent, 'Contents/Resources/chrome-pair'), extension = join(directory, 'extension');
  const desktop = join(parent, 'Contents/MacOS/Dragons Agent'), helper = join(directory, 'read-review-helper');
  const dir = join(parent, 'dg-cr-' + process.getuid()), path = join(dir, 'read');
  t.after(() => rm(parent, { recursive: true, force: true }));
  await mkdir(extension, { recursive: true }); await mkdir(join(parent, 'Contents/MacOS')); await symlink(process.execPath, desktop);
  function compile(target, flag) {
    execFileSync('/usr/bin/xcrun', ['clang', '-arch', 'arm64', '-mmacosx-version-min=13.3', '-Wall', '-Werror', '-fobjc-arc', flag,
      'desktop/native-browser/chrome-pair.m', '-framework', 'Security', '-framework', 'Foundation', '-o', target]);
  }
  compile(helper, `-DCHROME_READ_PARENT=${JSON.stringify(parent)}`); compile(join(directory, 'verify-peer'), '-DDESKTOP_VERIFIER');
  const id = [...createHash('sha256').update(extension).digest('hex').slice(0, 32)].map(x => 'abcdefghijklmnop'[parseInt(x, 16)]).join('');
  const installation = randomUUID(), hello = { type: 'chrome-read-v2', installation };
  function launch(bin = helper, extensionOrigin = `chrome-extension://${id}/`, first = hello) {
    const child = spawn(bin, [extensionOrigin], { stdio: ['pipe', 'pipe', 'ignore'], env: {} });
    child.stdin.on('error', () => {}); const exit = once(child, 'exit');
    t.after(() => { child.kill(); }); child.stdin.write(frame(first)); return { child, exit };
  }
  function make() { const b = createChromeReadBroker({ parent, directory, bindingParent: parent }); t.after(() => b.close()); return b; }
  async function linkProfile(id = installation) {
    const { child, exit } = launch(undefined, undefined, { type: 'chrome-link-v1', installation: id });
    const messages = []; readFrames(child.stdout, m => messages.push(m)); await once(child, 'close');
    assert.deepEqual(await exit, [0, null]); assert.deepEqual(messages, [{ type: 'linked' }]);
  }
  function rawReader(cb) {
    const socket = connect(path); socket.on('error', () => {});
    readFrames(socket, m => { if (m.type !== 'ready') cb(m, socket); }); socket.write(frame(hello)); return socket;
  }
  return { parent, directory, desktop, helper, path, dir, launch, make, installation, hello, linkProfile, rawReader };
}
async function untilSelected(b, s) {
  for (let i = 0; i < 250; i++) { const v = await b.select(s); if (v) return v; await wait(10); }
  assert.fail('no verified peer');
}

test('a verified automatic connection is not a profile link', mac, async t => {
  const f = await fixture(t), b = f.make(); await b.start();
  const { child, exit } = f.launch(); let requests = 0;
  readFrames(child.stdout, () => { requests++; child.stdin.write(frame({ type: 'selection', origin, selectionId: randomUUID() })); });
  for (let i = 0; i < 100 && child.exitCode === null; i++) { assert.equal(await b.select(signal()), null); await wait(10); }
  assert.equal(requests, 0); assert.deepEqual(await exit, [1, null]);
});

test('native host and broker: fragmented Chrome frames, exact select, one bound read and cancellation', mac, async t => {
  const f = await fixture(t), broker = f.make();
  assert.equal(await broker.select(signal()), null); await Promise.all([broker.start(), broker.start()]);
  await f.linkProfile();
  const { child, exit } = f.launch(), id = randomUUID(), seen = [];
  const cancel = new AbortController();
  const text = '\u0000'.repeat(16382) + '🐉';
  readFrames(child.stdout, request => {
    seen.push(request);
    if (seen.length === 3) { cancel.abort(); return; }
    const response = frame(request.type === 'select' ? { type: 'selection', selectionId: id, origin } : { type: 'result', text });
    child.stdin.write(response.subarray(0, 2)); setImmediate(() => child.stdin.write(response.subarray(2)));
  });
  assert.deepEqual(await untilSelected(broker, signal()), { origin, selectionId: id });
  assert.equal(await broker.read(randomUUID(), signal()), null);
  assert.equal(await broker.read(id, signal()), text); assert.equal(await broker.read(id, signal()), null);
  assert.equal(await broker.select(cancel.signal), null); assert.deepEqual(seen, [{ type: 'select' }, { type: 'read', selectionId: id }, { type: 'select' }]);
  await exit; await broker.close(); assert.equal(await broker.select(signal()), null);
});

test('two profiles on the same origin: only the manual link survives disconnect and Desktop restart', mac, async t => {
  const f = await fixture(t); let b = f.make(); await b.start();
  const wrong = randomUUID(), chosen = f.installation, wrongTraffic = [];
  function profile(installation, label, received) {
    const h = f.launch(undefined, undefined, { type: 'chrome-read-v2', installation });
    readFrames(h.child.stdout, m => {
      received.push(m.type);
      h.child.stdin.write(frame(m.type === 'select' ? { type: 'selection', origin, selectionId: randomUUID() } : { type: 'result', text: label }));
    });
    return h;
  }
  const rejectWrong = async () => { assert.deepEqual(await profile(wrong, 'wrong', wrongTraffic).exit, [1, null]); };
  await rejectWrong(); await f.linkProfile(chosen); await rejectWrong();
  const seen = [], first = profile(chosen, 'chosen', seen);
  const selected = await untilSelected(b, signal()); assert.equal(await b.read(selected.selectionId, signal()), 'chosen');
  const interrupted = await untilSelected(b, signal()); first.child.kill(); await first.exit;
  await rejectWrong(); assert.equal(await b.read(interrupted.selectionId, signal()), null); assert.equal(await b.select(signal()), null);
  await b.close(); b = f.make(); await b.start(); await rejectWrong();
  const second = profile(chosen, 'chosen again', seen); assert.equal(await b.read(interrupted.selectionId, signal()), null);
  assert.equal(await b.read((await untilSelected(b, signal())).selectionId, signal()), 'chosen again');
  await rejectWrong(); assert.deepEqual(wrongTraffic, []);
  // Even two verified helpers claiming the linked identity have no winning socket.
  const duplicate = profile(chosen, 'duplicate', []); await Promise.all([second.exit, duplicate.exit]);
  assert.equal(await b.select(signal()), null);
  await b.close(); b = f.make(); await b.start(); assert.deepEqual(await profile(chosen, 'stale', []).exit, [1, null]);
  await f.linkProfile(wrong); const replacement = profile(wrong, 'relinked', []);
  assert.equal(await b.read((await untilSelected(b, signal())).selectionId, signal()), 'relinked');
  const old = await untilSelected(b, signal()), fresh = randomUUID(); await f.linkProfile(fresh); await replacement.exit;
  assert.equal(await b.read(old.selectionId, signal()), null); await rejectWrong();
  const newPeer = profile(fresh, 'new link', []);
  assert.equal(await b.read(old.selectionId, signal()), null);
  assert.equal(await b.read((await untilSelected(b, signal())).selectionId, signal()), 'new link'); newPeer.child.kill(); await newPeer.exit;
});

test('native identity: wrong extension origin, copied helper, copied Desktop, legacy ticket', mac, async t => {
  const f = await fixture(t), b = f.make(); await b.start();
  await f.linkProfile(); // identity checks below must reject even the correctly linked installation
  const legacy = f.launch(undefined, undefined, 'a'.repeat(32)), answers = [];
  readFrames(legacy.child.stdout, m => answers.push(m)); await once(legacy.child, 'close'); assert.deepEqual(answers, ['no-session']);
  assert.deepEqual(await f.launch(undefined, 'chrome-extension://not-this-extension/').exit, [1, null]);
  assert.deepEqual(await f.launch(undefined, undefined, { type: 'chrome-read-v1', extra: 1 }).exit, [1, null]);
  for (const first of [{ type: 'chrome-read-v1' }, { type: 'chrome-link-v1' }, { ...f.hello, installation: 'invalid' }, { ...f.hello, extra: true }]) {
    assert.deepEqual(await f.launch(undefined, undefined, first).exit, [1, null]);
  }
  // Same cdhash, uid, extension origin and expected Desktop, but not the installed helper path.
  const copied = join(f.directory, 'copied-helper'); await copyFile(f.helper, copied);
  assert.deepEqual(await f.launch(copied).exit, [1, null]);
  // Same Desktop cdhash, but the kernel reports the node binary outside its expected installed path.
  await unlink(f.desktop); await copyFile(process.execPath, f.desktop, constants.COPYFILE_FICLONE);
  assert.deepEqual(await f.launch().exit, [1, null]); assert.equal(await b.select(signal()), null);
  const staging = join(f.parent, 'constrained'); await mkdir(staging);
  const packaged = await stageReviewHelper(staging, 'chrome', await readFile(f.helper));
  const denied = spawnSync(packaged, [], { input: frame({ type: 'chrome-read-v1' }), timeout: 2000 });
  assert.ok(denied.signal === 'SIGKILL' || ['EPERM', 'EACCES'].includes(denied.error?.code));
  assert.equal(denied.stdout?.length ?? 0, 0);
});

test('Desktop never restores a malformed or non-private installation association', mac, async t => {
  const f = await fixture(t), b = f.make(); await b.start(); await f.linkProfile(); await b.close();
  const dir = join(f.parent, 'Dragons Chrome Reader'), file = join(dir, 'linked-installation');
  assert.equal(await readFile(file, 'utf8'), createHash('sha256').update(f.installation).digest('hex'));
  await chmod(file, 0o644); await assert.rejects(f.make().start());
  await chmod(file, 0o600); await writeFile(file, '!'.repeat(64)); await assert.rejects(f.make().start());
  await unlink(file); await symlink(f.desktop, file); await assert.rejects(f.make().start());
});

test('broker lifecycle: exclusive owner, clean handoff, crash recovery, never unlinks unknown entries', mac, async t => {
  const f = await fixture(t), unused = f.make(); await unused.close(); await unused.close(); await assert.rejects(unused.start());
  const first = f.make(), next = f.make(); await first.start(); const inode = (await lstat(f.path)).ino;
  await assert.rejects(next.start()); assert.equal((await lstat(f.path)).ino, inode);
  await first.close(); await next.start(); await next.close();
  const code = `import {createChromeReadBroker} from ${JSON.stringify(new URL('../../desktop/chrome-read-broker.mjs', import.meta.url).href)}; const b = createChromeReadBroker(${JSON.stringify({ parent: f.parent, directory: f.directory, bindingParent: f.parent })}); await b.start();process.stdout.write('ready');`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill()); await once(child.stdout, 'data'); const dead = once(child, 'exit'); child.kill('SIGKILL'); await dead;
  assert.ok((await lstat(f.path)).isSocket()); const recovery = f.make(); await recovery.start(); await recovery.close();
  const live = createServer(s => s.destroy()); await new Promise(resolve => live.listen(f.path, resolve));
  const liveStat = await lstat(f.path), witness = join(f.dir, 'i' + liveStat.ino.toString(16)); await link(f.path, witness);
  const collide = f.make(); await assert.rejects(collide.start()); assert.equal((await lstat(f.path)).ino, liveStat.ino);
  await new Promise(resolve => live.close(resolve)); await unlink(witness);
  await writeFile(f.path, 'unowned'); await assert.rejects(collide.start()); assert.equal(await readFile(f.path, 'utf8'), 'unowned');
  await unlink(f.path); await symlink(f.helper, f.path); await assert.rejects(collide.start()); assert.ok((await lstat(f.path)).isSymbolicLink());
  await unlink(f.path); await chmod(f.dir, 0o755); await assert.rejects(collide.start()); await chmod(f.dir, 0o700);
  await collide.start(); await unlink(f.path); await writeFile(f.path, 'replacement'); await collide.close(); assert.equal(await readFile(f.path, 'utf8'), 'replacement');
});

test('malformed, oversized, unsolicited or cancelled responses cannot become subsequent results', mac, async t => {
  const f = await fixture(t), b = f.make(); await b.start(); await f.linkProfile();
  await unlink(f.helper); await symlink(process.execPath, f.helper); const id = randomUUID();
  for (const invalid of [Buffer.from([1, 0, 0, 0, 255]), Buffer.from([255, 255, 255, 255]),
    frame({ type: 'result', text: 'premature' }), frame({ type: 'selection', selectionId: id, origin: origin + '/private' }),
    frame({ type: 'selection', selectionId: id, origin, extra: true }), frame({ type: 'selection', selectionId: 'bad', origin }),
    Buffer.concat([frame({ type: 'selection', selectionId: id, origin }), frame({ type: 'unavailable' })])]) {
    let sent = false; const socket = f.rawReader((_, sock) => { sent = true; sock.write(invalid); });
    const ended = once(socket, 'close');
    for (let i = 0; i < 250 && !sent; i++) { assert.equal(await b.select(signal()), null); if (!sent) await wait(10); }
    assert.ok(sent); await ended; assert.equal(await b.read(id, signal()), null);
  }
  const socket = connect(f.path); socket.on('error', () => {}); const ended = once(socket, 'close');
  socket.write(frame({ type: 'unavailable' })); await ended;
});

test('a partial response cannot survive the operation deadline or shadow a reconnect', mac, async t => {
  const f = await fixture(t), b = f.make(); await b.start(); await f.linkProfile();
  await unlink(f.helper); await symlink(process.execPath, f.helper); const id = randomUUID();
  const socket = f.rawReader((request, socket) => {
    if (request.type === 'select') socket.write(frame({ type: 'selection', origin, selectionId: id }));
    else socket.write(frame({ type: 'result', text: 'never complete' }).subarray(0, 7));
  });
  const ended = once(socket, 'close');
  assert.equal((await untilSelected(b, signal())).selectionId, id);
  assert.equal(await b.read(id, signal()), null); await ended;
  const next = f.rawReader((_, sock) => sock.write(frame({ type: 'selection', origin, selectionId: id })));
  assert.equal(await b.read(id, signal()), null); assert.equal((await untilSelected(b, signal())).selectionId, id); next.destroy();
});

test('native relay fails closed on a wrong direction, extra fields or an unbound read', mac, async t => {
  const f = await fixture(t); await mkdir(f.dir, { mode: 0o700 });
  const server = createServer(); await new Promise(resolve => server.listen(f.path, resolve)); t.after(() => server.close());
  for (const [request, response] of [[{ type: 'result' }], [{ type: 'select', other: true }],
    [{ type: 'read', selectionId: randomUUID() }], [{ type: 'select' }, { type: 'result', text: 'too soon' }],
    [{ type: 'select' }, { type: 'selection', selectionId: randomUUID(), origin, extra: true }]]) {
    const connected = once(server, 'connection'), { child, exit } = f.launch();
    const [socket] = await connected; socket.on('error', () => {}); const seen = [], returned = [];
    readFrames(socket, m => { if (m.type === 'chrome-read-v2') socket.write(Buffer.concat([frame({ type: 'ready' }), frame(request)])); else returned.push(m); }); readFrames(child.stdout, m => { seen.push(m); if (response) child.stdin.write(frame(response)); });
    assert.deepEqual(await exit, [1, null]); socket.destroy();
    assert.deepEqual(seen, response ? [request] : []); assert.deepEqual(returned, []);
  }
});
