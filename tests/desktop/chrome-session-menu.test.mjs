import test from 'node:test';
import assert from 'node:assert/strict';
import { createChromeSessionMenu } from '../../desktop/chrome-session-menu.mjs';

function fixture(show) {
  const local = {}, links = [], window = { isFocused: () => true, isDestroyed: () => false };
  const menu = createChromeSessionMenu({ local, window, dialog: { showMessageBox: show }, makeLink: async () => {
    const link = { closed: false, close() { this.closed = true; }, async start() { return 'fixture-only'; }, async select() { return this.closed ? null : 'selected'; } };
    links.push(link); return link;
  } });
  return { local, links, window, menu };
}

test('menu grants only on explicit continue; stop and replacement revoke captured bridges', async () => {
  let response = 0;
  const f = fixture(async () => ({ response }));
  assert.equal(f.links.length, 0);
  await f.menu.items()[0].click(); assert.equal(f.links[0].closed, true); assert.equal(f.local.personalBrowser, undefined);
  response = 1;
  await f.menu.items()[0].click(); const original = f.local.personalBrowser.bridge;
  assert.equal(await original.select(), 'selected');
  await f.menu.items()[0].click(); assert.equal(await original.select(), null);
  const current = f.local.personalBrowser.bridge;
  f.menu.items()[1].click(); assert.equal(await current.select(), null); assert.equal(f.local.personalBrowser, undefined);
  f.menu.close(); assert.deepEqual(f.menu.items(), []);
});

test('disposal during a pending native dialog cannot attach browser capabilities', async () => {
  const f = fixture((_window, opts) => new Promise(resolve => opts.signal.addEventListener('abort', () => resolve({ response: 1 }))));
  const start = f.menu.items()[0].click(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.local.personalBrowser, undefined); f.menu.close(); await start;
  assert.equal(f.links[0].closed, true); assert.equal(f.local.personalBrowser, undefined);
});
