import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createMacChromeDriver, MacChromeDriverError } from '../../dist/desktop/mac-chrome-driver.js';

const origin = 'https://docs.example.com', url = `${origin}/guide?chapter=2#start`;
const signal = new AbortController().signal;
const fails = code => error => error instanceof MacChromeDriverError && error.code === code && !/private-fixture/.test(error.message);
const tab = (id, location = url, label = 'Guide') => ({ id: () => String(id), url: () => location, title: () => label });
function collection(items) {
  items.byId = id => items.find(x => x.id() === id);
  items.whose = (query, modifiers) => {
    assert.ok(modifiers.considering.includes('case'));
    const matches = () => items.filter((item, i) => query._and.every(term => {
      const [[key, value]] = Object.entries(term);
      return item[key]() === value;
    }));
    return { title: () => { items.beforeTitle?.(); return matches().map(t => t.title()); } };
  };
  return items;
}
function windowWith(id, tabs, mode = 'normal') {
  const win = { id: () => String(id), mode: () => mode, tabs: collection(tabs), writes: [], active: 1,
    activeTab() { return this.tabs[this.active - 1]; },
    get activeTabIndex() { return () => this.active; },
    set activeTabIndex(value) { this.writes.push(value); this.active = value; this.afterSet?.(); },
  };
  return win;
}
// The production executable is never started. Evaluate the exact fixed source carried by
// its argv, with only the Objective-C/JXA calls needed by the driver available in the VM.
function harness(windows, opts = {}) {
  const f = { calls: [], pids: [], killed: [], windows: collection(windows) };
  const chrome = { running: () => opts.running !== false, windows: f.windows };
  const instance = { bundleURL: { path: opts.path ?? '/Applications/Google Chrome.app' }, processIdentifier: 123 };
  f.driver = createMacChromeDriver({ platform: opts.platform ?? 'darwin', spawn(file, argv, options) {
    assert.equal(file, '/usr/bin/osascript'); assert.deepEqual(argv.slice(0, 3), ['-l', 'JavaScript', '-e']); assert.equal(argv.length, 4);
    assert.equal(options.shell, false); assert.deepEqual(options.stdio, ['pipe', 'pipe', 'ignore']);
    const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough();
    child.kill = sig => { f.killed.push(sig); queueMicrotask(() => child.emit('close', null, sig)); return true; };
    let stdin = ''; child.stdin.on('data', b => { stdin += b; });
    child.stdin.on('end', () => {
      if (opts.hang) return;
      const context = { Application(pid) { assert.equal(pid, 123); f.pids.push(pid); return chrome; },
        // Replace only the native transport in the VM. The separate macOS receiver test
        // exercises the actual AppleScript and inspects the setter sent on the wire.
        syntheticSwitch(pid, key, tabKey, url, slot) {
          assert.equal(pid, 123); f.windows.beforeSet?.();
          const w = f.windows[0], tab = w?.tabs[slot - 1];
          if (w?.id() === key && w.mode() === 'normal' && tab?.id() === tabKey && tab.url() === url) w.activeTabIndex = slot;
        },
        ObjC: { import() {}, unwrap: v => v }, $: {
          NSFileHandle: { fileHandleWithStandardInput: { readDataToEndOfFile: stdin } },
          NSString: { alloc: { initWithDataEncoding: data => data } }, NSUTF8StringEncoding: 4,
          NSRunningApplication: { runningApplicationsWithBundleIdentifier(identifier) {
            assert.equal(identifier, 'com.google.Chrome');
            return { count: opts.instances ?? 1, objectAtIndex: () => instance };
          } },
        } };
      const output = opts.output ?? vm.runInNewContext(argv[3] + '\nswitchTab = syntheticSwitch; run()', context, { timeout: 1000 });
      child.stdout.end(output); child.emit('close', 0, null);
    });
    f.calls.push(argv); return child;
  } });
  return f;
}

test('lists only approved normal tabs; never asks for off-origin, credential or private-window titles', async () => {
  let hiddenReads = 0;
  const forbidden = [origin + '.evil.test', 'http://docs.example.com/a', 'https://u:p@docs.example.com/x', 'https://docs.example.com@other.example/x', `${origin}/?access_token=private-fixture`];
  const hidden = forbidden.map((location, i) => ({ ...tab(i + 1, location), title() { hiddenReads++; return 'private-fixture'; } }));
  const incognito = windowWith(3, [], 'incognito'); Object.defineProperty(incognito, 'tabs', { get() { hiddenReads++; throw Error(); } });
  const safe = tab(100), secretTitle = tab(101, url, 'password=private-fixture');
  const f = harness([windowWith(2, [...hidden, safe, secretTitle]), incognito]);
  const listed = await f.driver.list(origin, signal);
  assert.deepEqual(listed, [{ windowId: 2, tabId: 100, url, title: 'Guide' }, { windowId: 2, tabId: 101, url, title: '' }]);
  assert.equal(hiddenReads, 0); assert.deepEqual(f.pids, [123]);
});

test('a navigation between URL preflight and title read does not fetch the new title', async () => {
  const target = tab(9), front = windowWith(1, [target]); let titles = 0;
  front.tabs.beforeTitle = () => { target.url = () => 'https://other.example/'; };
  target.title = () => { titles++; return 'private-fixture'; };
  assert.deepEqual(await harness([front]).driver.list(origin, signal), []); assert.equal(titles, 0);
});

test('select uses observed active tab/title, never foregrounds a background or private window', async () => {
  const target = tab(11), front = windowWith(1, [tab(10), target]), back = windowWith(2, [tab(12)]);
  const f = harness([front, back]); const [, chosen, background] = await f.driver.list(origin, signal);
  target.title = () => 'Renamed';
  assert.deepEqual(await f.driver.select(origin, chosen, signal), { ...chosen, title: 'Renamed' });
  assert.deepEqual(front.writes, [2]);
  await assert.rejects(f.driver.select(origin, background, signal), fails('stale'));
  front.mode = () => 'incognito'; await assert.rejects(f.driver.select(origin, chosen, signal), fails('stale'));
  assert.deepEqual(back.writes, []); assert.deepEqual(front.writes, [2]);
  assert.equal(new Set(f.calls.map(args => args[3])).size, 1); assert.ok(!f.calls[0][3].includes(url));
});

test('rejects exact URL mismatches before write and observed selection races after write', async () => {
  const target = tab(20), front = windowWith(1, [tab(10), target]); const f = harness([front]);
  const [, chosen] = await f.driver.list(origin, signal);
  target.url = () => `${url}2`; await assert.rejects(f.driver.select(origin, chosen, signal), fails('stale'));
  assert.deepEqual(front.writes, []); target.url = () => url;
  for (const race of [() => { front.active = 1; }, () => { target.url = () => `${url}2`; }, () => { f.windows.unshift(windowWith(5, [])); }]) {
    target.url = () => url; front.afterSet = race; await assert.rejects(f.driver.select(origin, chosen, signal), fails('switch_unverified'));
  }
});

test('distinguishes a guarded setter exception from a switch that could not be observed', async () => {
  const front = windowWith(1, [tab(10), tab(20)]), f = harness([front]);
  const [, chosen] = await f.driver.list(origin, signal);
  f.windows.beforeSet = () => { throw Error('private-fixture'); };
  await assert.rejects(f.driver.select(origin, chosen, signal), fails('switch_command_failed'));
  assert.deepEqual(front.writes, []);
  f.windows.beforeSet = undefined;
  front.afterSet = () => { front.active = 1; };
  await assert.rejects(f.driver.select(origin, chosen, signal), fails('switch_unverified'));
  assert.deepEqual(front.writes, [2]);
});

test('availability, permission, invalid origin and cancellation failures are typed and safe', async () => {
  for (const [opts, code] of [[{ instances: 0 }, 'not_running'], [{ path: '/other/Google Chrome.app' }, 'unavailable'], [{ running: false }, 'not_running'], [{ platform: 'linux' }, 'unsupported']]) {
    const f = harness([], opts); await assert.rejects(f.driver.list(origin, signal), fails(code));
    if (opts.platform) assert.equal(f.calls.length, 0);
    if (opts.path || opts.instances === 0) assert.equal(f.pids.length, 0);
  }
  const win = windowWith(1, []); win.mode = () => { throw Object.assign(Error('private-fixture'), { errorNumber: -1743 }); };
  const f = harness([win]); await assert.rejects(f.driver.list(origin, signal), fails('denied'));
  await assert.rejects(f.driver.list(origin + '/path', signal), fails('invalid_origin'));
  await assert.rejects(f.driver.list(origin, AbortSignal.abort('private-fixture')), fails('aborted')); assert.equal(f.calls.length, 1);
  const hung = harness([], { hang: true }), controller = new AbortController(); const pending = hung.driver.list(origin, controller.signal);
  controller.abort(); await assert.rejects(pending, fails('aborted')); assert.deepEqual(hung.killed, ['SIGKILL']);
});

test('native JXA NSArray counts admit exactly one running app and never coerce malformed values', async () => {
  const f = harness([windowWith(1, [tab(2)])], { instances: '1' });
  assert.deepEqual(await f.driver.list(origin, signal), [{ windowId: 1, tabId: 2, title: 'Guide', url }]);
  for (const [instances, code] of [['0', 'not_running'], ['2', 'unavailable'], [2, 'unavailable'], ['01', 'unavailable'], [true, 'unavailable']]) {
    const other = harness([], { instances });
    await assert.rejects(other.driver.list(origin, signal), fails(code));
    assert.deepEqual(other.pids, []);
  }
});

test('a change at the setter itself cannot retarget a window, tab index or URL', async () => {
  for (const move of ['front', 'position', 'location']) {
    const target = tab(20), front = windowWith(1, [tab(10), target]); const f = harness([front]);
    const [, chosen] = await f.driver.list(origin, signal);
    f.windows.beforeSet = () => {
      if (move === 'front') f.windows.unshift(windowWith(5, []));
      if (move === 'position') front.tabs.reverse();
      if (move === 'location') target.url = () => url.toUpperCase();
    };
    await assert.rejects(f.driver.select(origin, chosen, signal), fails('switch_unverified'));
    assert.deepEqual(front.writes, []);
  }
});

test('fixed deadline kills a stalled runner and never returns late data', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = harness([], { hang: true }); const pending = f.driver.list(origin, signal);
  t.mock.timers.tick(8000); await assert.rejects(pending, fails('timeout'));
  assert.deepEqual(f.killed, ['SIGKILL']);
});

test('bounded traversal, reply size and host revalidation', async () => {
  const many = Array.from({ length: 100 }, (_, i) => tab(i + 1));
  const f = harness([windowWith(1, many)]); const result = await f.driver.list(origin, signal);
  assert.ok(result.length > 0 && result.length < many.length);
  for (const output of ['private-fixture', ' '.repeat(256 * 1024), JSON.stringify({ tabs: [{ windowId: 1, tabId: 1, title: 'private-fixture', url: 'https://other.example.com/' }] })]) {
    await assert.rejects(harness([], { output }).driver.list(origin, signal), fails('unavailable'));
  }
});
