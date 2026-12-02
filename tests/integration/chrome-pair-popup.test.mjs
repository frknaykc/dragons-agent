import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../../desktop/personal-browser/chrome-pair/pair.mjs', import.meta.url), 'utf8');
for (const [reply, expected] of [['paired', 'PASS: paired with Dragons Desktop'], ['no-session', 'No matching Desktop session.'], ['desktop-identity', 'Desktop identity check failed.'], ['bad', 'Unexpected helper response.'], [null, 'Chrome could not find the registered helper.']]) {
  test(`Chrome popup reports ${reply ?? 'missing host'} without displaying the ticket`, async () => {
    const input = { value: '01'.repeat(16) }, status = {}; let submit, receive, disconnect, closed = false;
    const form = { addEventListener: (_, fn) => { submit = fn; }, querySelector: () => input };
    const runtime = { connectNative(name) {
      assert.equal(name, 'org.dragonsagent.desktop_pair');
      return { onMessage: { addListener: fn => { receive = fn; } }, onDisconnect: { addListener: fn => { disconnect = fn; } },
        postMessage(ticket) { assert.equal(ticket, '01'.repeat(16)); if (reply === null) { runtime.lastError = { message: 'Specified native messaging host not found.' }; disconnect(); } else receive(reply); },
        disconnect() { closed = true; } };
    } };
    runInNewContext(source, { document: { querySelector: sel => sel === 'form' ? form : status }, chrome: { runtime }, navigator: { userActivation: { isActive: true } }, setTimeout, clearTimeout });
    await submit({ isTrusted: true, preventDefault() {} });
    assert.equal(status.textContent, expected); assert.equal(input.value, ''); assert.equal(closed, true);
  });
}
