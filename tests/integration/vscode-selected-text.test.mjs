import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { decodeDocument, encodeDocument } from '../../extensions/vscode-selected-text/document.mjs';
import { selectedTextEditor } from '../fixtures/selected-text-editor.mjs';

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dragons-selected-text-'));
  t.after(() => rm(dir, { recursive: true, force: true })); return dir;
}
test('command exports just one selected range into a newly chosen private review document', async t => {
  const dest = join(await temporary(t), 'selection.dragonsrequest');
  const f = selectedTextEditor('One\r\ntwo', dest);
  assert.equal(f.pickers + f.rangeReads, 0);
  await f.command({ text: '/untrusted', send: true }); // external command arguments cannot select data or destination
  const bytes = await readFile(dest);
  assert.equal(decodeDocument(bytes), 'One\ntwo'); assert.deepEqual(JSON.parse(bytes), { version: 1, text: 'One\ntwo' });
  if (process.platform !== 'win32') assert.equal((await stat(dest)).mode & 0o777, 0o600);
  assert.equal(f.pickers, 1); assert.equal(f.rangeReads, 1); assert.equal(f.notices.length, 1);
  assert.ok(!f.notices[0].includes(dest) && !f.notices[0].includes('One'));
});
test('activation does not read; unsupported ranges and remote contexts never open a picker', async () => {
  for (const mode of ['empty', 'oversize', 'multiple', 'remote-window', 'remote-document', 'remote-authority', 'slash']) {
    const f = selectedTextEditor(mode === 'empty' ? '' : mode === 'oversize' ? 'a'.repeat(8193) : mode === 'slash' ? '\n /help' : 'fixture', undefined);
    if (mode === 'multiple') f.editor.selections.push(f.editor.selection);
    if (mode === 'remote-window') f.api.env.remoteName = 'ssh-remote';
    if (mode === 'remote-document') f.editor.document.uri.scheme = 'vscode-remote';
    if (mode === 'remote-authority') f.editor.document.uri.authority = 'server';
    await f.command(); assert.equal(f.pickers, 0, mode); assert.equal(f.rangeReads, mode === 'slash' ? 1 : 0, mode);
  }
});
test('cancel, non-local destinations, and other suffixes do not write; existing files are never replaced', async t => {
  const dir = await temporary(t), dest = join(dir, 'selection.dragonsrequest');
  for (const mode of ['cancel', 'scheme', 'authority', 'query', 'fragment', 'suffix']) {
    const f = selectedTextEditor('fixture', dest);
    if (mode === 'cancel') f.target = undefined;
    else if (mode === 'suffix') f.target.fsPath += '.txt';
    else f.target[mode] = 'untrusted';
    await f.command(); assert.deepEqual(await readdir(dir), [], mode);
  }
  await writeFile(dest, 'original fixture');
  for (const path of [dest, ...(process.platform === 'win32' ? [] : [join(dir, 'link.dragonsrequest')])]) {
    if (path !== dest) await symlink(dest, path);
    const f = selectedTextEditor('replacement fixture', path); await f.command();
    assert.equal(await readFile(dest, 'utf8'), 'original fixture'); assert.equal(f.warnings.length, 1);
  }
});
test('wire bounds count UTF-8 bytes; malformed UTF-8, duplicate fields and active types fail closed', () => {
  const text = 'é'.repeat(4096); assert.equal(decodeDocument(encodeDocument(text)), text);
  for (const bad of ['é'.repeat(4097), ' \n', 'abc\u0007', '@folder(.)', '@image(clipboard)', 'file:///private/file', 'command:workbench.action', '<img src=x>']) assert.throws(() => encodeDocument(bad));
  for (const bad of [Buffer.from([0xff]), Buffer.from('{"text":"safe","version":1,"text":"unsafe"}'), Buffer.from('{"version":2,"text":"selection"}')]) assert.throws(() => decodeDocument(bad));
});
