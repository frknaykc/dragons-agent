import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { macChromeAutomationSource } from '../../dist/desktop/mac-chrome-driver.js';

const mac = { skip: process.platform !== 'darwin' || process.arch !== 'arm64', timeout: 45000 };
const source = resolve('desktop/native-tabs/tab-agent.m');
const identity = resolve('desktop/native-browser/launch-identity.h');
test('production AppleScript sends one guarded switch event to a synthetic receiver', mac, async t => {
  const root = await mkdtemp(join(tmpdir(), 'dg-switch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, 'receiver'), script = join(root, 'switch.js');
  execFileSync('/usr/bin/xcrun', ['clang', '-fobjc-arc', '-framework', 'AppKit', '-framework', 'OSAKit',
    'tests/fixtures/chrome-switch-event.m', '-o', bin]);
  await writeFile(script, macChromeAutomationSource + `\nfunction selfTest() {
    switchTab($.NSProcessInfo.processInfo.processIdentifier, '51', '37', 'https://fixture.invalid/test', 2); return 'ok';
  }`);
  const predicate = execFileSync(bin, [script], { encoding: 'utf8' });
  for (const guard of ["'seld':'acTI'", "'form':'test'", "'want':'cwin'", "'ID  '", '"51"', "'mode'", '"normal"', "'pidx'", "'CrTb'", '"37"', "'URL '", '"https://fixture.invalid/test"'])
    assert.ok(predicate.includes(guard), guard);
  for (const prop of ['ID  ', 'mode', 'pidx']) assert.ok(predicate.includes(`'seld':'${prop}', 'from':'exmn'`), `window property ${prop} must reference the window under test`);
  await writeFile(script, macChromeAutomationSource + `\nfunction selfTest() {
    try { switchTab($.NSProcessInfo.processInfo.processIdentifier, '51', '37', 'https://fixture.invalid/test', 2); }
    catch (e) { if (e.errorNumber === -1743) return 'ok'; } return 'incorrect';
  }`);
  execFileSync(bin, [script], { env: { ...process.env, DG_FIXTURE_DENY: '1' } });
});
function frame(value) {
  const body = Buffer.from(JSON.stringify(value)), header = Buffer.alloc(4);
  header.writeUInt32LE(body.length); return Buffer.concat([header, body]);
}

// A console-only supervisor and synthetic JXA. Nothing launches an application, asks
// for automation permission, enumerates running apps or addresses another app via AE.
// Short relative socket addresses are resolved inside the private temporary stage.
const supervisor = `#import "${identity}"
int main(int argc, char **argv) { @autoreleasepool {
  alarm(10); audit_token_t gui; struct sockaddr_un a = {.sun_family=AF_UNIX, .sun_path="gui.sock"};
  int c=socket(AF_UNIX, SOCK_STREAM, 0), s=socket(AF_UNIX, SOCK_STREAM, 0);
  if(connect(c,(void*)&a,sizeof a) || !socketIdentity(c,&gui) || !launchAddress(&gui,&a)
      || bind(s,(void*)&a,sizeof a) || listen(s,1) || write(1,"!",1)!=1) return 2;
  int lease=accept(s,NULL,NULL); if(argc==2) gui.val[7]^=1;
  if(lease<0 || write(lease,&gui,sizeof gui)!=sizeof gui) return 3;
  char byte; read(lease,&byte,1); return 0;
} }`;
const probe = `#define main tabAgentMain
#import "${source}"
#undef main
int main(void) { @autoreleasepool {
  if(!armDeadline()) return 1; struct sockaddr_un addr = {.sun_family=AF_UNIX, .sun_path="gui.sock"};
  int fd=socket(AF_UNIX,SOCK_STREAM,0);
  return fd<0 || connect(fd,(void*)&addr,sizeof addr) || serveGui(fd);
} }`;
const synthetic = `function run(requestText) {
  if (typeof requestText !== 'string') return 'bad descriptor';
  const req = JSON.parse(requestText);
  if (req.origin === 'https://wait.test') {
    ObjC.import('Foundation');
    $.NSFileHandle.fileHandleWithStandardError.writeData($('!').dataUsingEncoding($.NSUTF8StringEncoding));
    $.NSThread.sleepForTimeInterval(30);
  }
  if (req.origin === 'https://large.test') return ' '.repeat(131073);
  if (req.origin === 'https://status.test') return JSON.stringify({error:'switch_command_failed'});
  if (req.op === 'list') return JSON.stringify({tabs:[]});
  return JSON.stringify({tabs:[{windowId:req.windowId,tabId:req.tabId,title:'fixture',url:req.url}]});
}`;

async function build(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dg-tab-')));
  t.after(() => rm(root, { force: true, recursive: true }));
  const bin = join(root, 'Dragons Tab Control.app/Contents/MacOS');
  const launchBin = join(root, 'chrome-pair/Reader Launcher.app/Contents/MacOS');
  for (const dir of [bin, launchBin, join(root, 'Dragons Agent.app/Contents/MacOS')]) await mkdir(dir, { recursive: true });
  const launcher = join(launchBin, 'desktop-read-launcher'), agent = join(bin, 'tab-agent');
  await writeFile(join(root, 'supervisor.m'), supervisor); await writeFile(join(root, 'probe.m'), probe);
  await writeFile(join(root, 'tab-script.h'), `static NSString * const DGTabScript = @${JSON.stringify(synthetic)};\n`);
  function compile(file, output, defines = []) {
    execFileSync('/usr/bin/xcrun', ['clang', '-fobjc-arc', '-Wall', '-Werror', '-Wno-unused-function', '-mmacosx-version-min=13.3',
      '-framework', 'Foundation', '-framework', 'Security', '-framework', 'OSAKit', '-I', root,
      '-DDRAGONS_TEST_AUTHORITY_PARENT="."', ...defines, file, '-o', output]);
  }
  const sign = (file, flags = []) => execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', '--options', 'runtime', ...flags, file], { stdio: 'pipe' });
  compile(join(root, 'supervisor.m'), launcher); sign(launcher);
  const signature = spawnSync('/usr/bin/codesign', ['--display', '--verbose=4', launcher], { encoding: 'utf8' });
  assert.equal(signature.status, 0);
  const pin = `-DDRAGONS_TAB_LAUNCHER_CDHASH="${/^CDHash=([a-f0-9]{40})$/m.exec(signature.stderr)[1]}"`;
  compile(source, agent, [pin]);
  assert.equal(spawnSync(agent, [], { env: {}, cwd: root, timeout: 3000 }).status, 1, 'direct launch is not authority');
  assert.equal(spawnSync(agent, ['extra'], { env: {}, cwd: root, timeout: 3000 }).status, 1);
  sign(agent, ['--launch-constraint-parent', resolve('desktop/native-browser/launcher-parent.plist')]);
  const denied = spawnSync(agent, [], { env: {}, cwd: root, timeout: 3000 });
  assert.ok(denied.signal === 'SIGKILL' || ['EPERM', 'EACCES'].includes(denied.error?.code));
  const binary = join(bin, 'console-probe'); compile(join(root, 'probe.m'), binary, [pin]);
  const badPin = join(bin, 'wrong-pin'); compile(join(root, 'probe.m'), badPin, ['-DDRAGONS_TAB_LAUNCHER_CDHASH="0000000000000000000000000000000000000000"']);
  return { root, launcher, binary, badPin };
}

test('one attested GUI, one bounded frame and a revocable lease, without live automation', mac, async t => {
  const f = await build(t);
  async function session(name, options, check) {
    await t.test(name, { timeout: 12000 }, async st => {
      // This test file runs in its own process. Keep short socket names inside an
      // isolated cwd even when the user's temporary directory has a long path.
      const dir = join(f.root, name.replaceAll(' ', '-')); await mkdir(dir);
      const previous = process.cwd(); process.chdir(dir);
      const server = createServer(); server.listen('gui.sock'); await once(server, 'listening');
      const children = [], sockets = [];
      st.after(async () => {
        for (const s of sockets) s.destroy();
        await Promise.all(children.map(async c => {
          if (c.exitCode !== null || c.signalCode !== null) return;
          const done = once(c, 'exit'); c.kill('SIGKILL'); await done;
        }));
        await new Promise(resolve => server.close(resolve)); process.chdir(previous);
      });
      function start(binary, args = []) {
        const c = spawn(binary, args, { cwd: dir, env: { HOME: dir }, stdio: ['ignore', 'pipe', 'pipe'] }); children.push(c); return c;
      }
      function next() { return once(server, 'connection').then(([s]) => { sockets.push(s); s.on('error', () => {}); return s; }); }
      const route = next(), authority = start(f.launcher, options.mismatch ? ['mismatch'] : []);
      await Promise.all([route, once(authority.stdout, 'data')]);
      const accepted = next(), helper = start(options.badPin ? f.badPin : f.binary);
      const done = once(helper, 'close'), sock = await accepted, parts = [];
      sock.on('data', b => parts.push(b)); const closed = new Promise(resolve => sock.once('close', resolve));
      const output = async () => { await closed; return Buffer.concat(parts); };
      await check({ sock, helper, authority, done, output });
    });
  }
  const origin = 'https://fixture.test', list = { op: 'list', origin };
  const select = { op: 'select', origin, windowId: 1, tabId: 2, url: origin + '/%22);throw(Error());//' };
  for (const [name, msg, expected] of [
    ['list', list, { tabs: [] }], ['select data is not source', select, { tabs: [{ windowId: 1, tabId: 2, title: 'fixture', url: select.url }] }],
    ['bad request', { ...list, source: 'arbitrary' }, { error: 'unavailable' }],
    ['switch stage crosses the native frame', { ...select, origin: 'https://status.test', url: 'https://status.test/test' }, { error: 'switch_command_failed' }],
    ['switch stage rejected for list', { ...list, origin: 'https://status.test' }, { error: 'unavailable' }],
    ['oversized output', { ...list, origin: 'https://large.test' }, { error: 'unavailable' }],
  ]) await session(name, {}, async ({ sock, done, output }) => {
    const data = frame(msg); sock.write(data.subarray(0, 2)); sock.write(data.subarray(2));
    assert.deepEqual(await done, [0, null]); assert.deepEqual(await output(), frame(expected));
  });
  for (const [name, options] of [['wrong pin', { badPin: true }], ['wrong token', { mismatch: true }]])
    await session(name, options, async ({ done, output }) => {
      assert.deepEqual(await done, [1, null]); assert.equal((await output()).length, 0);
    });
  const oversized = Buffer.alloc(4); oversized.writeUInt32LE(8193);
  for (const [name, data] of [['empty frame', Buffer.alloc(4)], ['oversized frame', oversized],
    ['pipelined requests', Buffer.concat([frame(list), frame(list)])]]) {
    await session(name, {}, async ({ sock, done, output }) => {
      sock.write(data); assert.deepEqual(await done, [1, null]); assert.equal((await output()).length, 0);
    });
  }
  await session('absolute script deadline', {}, async ({ sock, helper, done, output }) => {
    const entered = once(helper.stderr, 'data'); sock.write(frame({ op: 'list', origin: 'https://wait.test' }));
    assert.equal(String((await entered)[0]), '!');
    assert.deepEqual(await done, [null, 'SIGALRM']); assert.equal((await output()).length, 0);
  });
  for (const peer of ['GUI', 'launcher']) await session(`${peer} death during script`, {}, async ({ sock, helper, authority, done }) => {
    const entered = once(helper.stderr, 'data'); sock.write(frame({ op: 'list', origin: 'https://wait.test' }));
    assert.equal(String((await entered)[0]), '!');
    if (peer === 'GUI') sock.destroy(); else authority.kill('SIGKILL');
    assert.deepEqual(await done, [1, null]); // Not the absolute deadline's SIGALRM.
  });
});
