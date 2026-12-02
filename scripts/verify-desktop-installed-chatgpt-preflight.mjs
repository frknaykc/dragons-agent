import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, realpath, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { extractFile } from '@electron/asar';
import { getDragonsConfigPath, saveDragonsConfig } from '../dist/config.js';
import { packagedChatGPTDiagnostics, packagedCredentialPreflightSettled, packagedDiagnosticFailureClass } from '../tests/acceptance/packaged-chatgpt-diagnostics.mjs';
import { packagedKeychainEnvironment, preparePackagedKeychainContext } from '../tests/acceptance/packaged-keychain-context.mjs';

// No task, login or logout is requested. Only credential readiness is probed;
// refresh is denied BEFORE the production manager captures its transport.
// Renderer-initiated metadata discovery is counted and its transport denied too.
const executable = process.argv[2];
if (!executable || process.argv.length !== 3 || process.platform !== 'darwin') {
  throw new Error('Usage (macOS): node scripts/verify-desktop-installed-chatgpt-preflight.mjs <packaged-app-executable>');
}
const root = await realpath(await mkdtemp(join(tmpdir(), 'dragons-chatgpt-preflight-')));
const appHome = join(root, 'home');
const workspace = join(root, 'workspace');
let child;
let socket;
let context;
let diagnostic;
let stage = 'setup';
let nextId = 1_000_000;
let graceful = false;
const pending = new Map();
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const deadline = setTimeout(() => child?.kill('SIGKILL'), 90_000);
function request(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Diagnostic inspector timed out.')); }, 5_000);
    pending.set(id, { resolve, reject, timer });
    try { socket.send(JSON.stringify({ id, method, params })); }
    catch { clearTimeout(timer); pending.delete(id); reject(new Error('Diagnostic inspector unavailable.')); }
  });
}
async function evaluate(expression) {
  const result = await request('Runtime.evaluate', { expression, returnByValue: true });
  if (result.exceptionDetails) throw new Error('Diagnostic evaluation failed.');
  return result.result?.value;
}
async function snapshot() {
  const value = await evaluate(diagnostic.snapshot);
  assert.ok(value && typeof value === 'object' && Object.values(value).every(item => typeof item === 'number' || typeof item === 'boolean'));
  return value;
}
try {
  await mkdir(appHome, { recursive: true });
  await mkdir(workspace, { recursive: true });
  await saveDragonsConfig({ provider: 'chatgpt', models: { chatgpt: 'gpt-6-astra' }, maxTurns: 3, retryMaxAttempts: 1 }, getDragonsConfigPath({ homeDirectory: appHome }));
  const asar = resolve(executable, '..', '..', 'Resources/app.asar');
  const source = name => extractFile(asar, `dist/${name}.js`).toString('utf8');
  const configSource = source('config');
  diagnostic = packagedChatGPTDiagnostics({ authSource: source('provider/codex-auth'), storeSource: source('provider/credential-store'), discoverySource: source('provider/codex-models') });
  console.log('PREFLIGHT_ARTIFACT_SHA256=' + createHash('sha256').update(await readFile(asar)).digest('hex'));
  child = spawn(resolve(executable), ['--inspect-brk=127.0.0.1:0', `--user-data-dir=${join(root, 'chromium')}`, `--workspace=${workspace}`], {
    cwd: root, env: packagedKeychainEnvironment({ realHome: homedir(), appHome, root, path: process.env.PATH || '' }),
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  stage = 'inspector';
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Diagnostic startup timed out.')), 10_000);
    let buffer = '';
    child.once('error', () => { clearTimeout(timer); reject(new Error('Diagnostic startup failed.')); });
    child.once('exit', () => { clearTimeout(timer); reject(new Error('Diagnostic process exited.')); });
    child.stderr.on('data', chunk => {
      buffer = (buffer + chunk).slice(-8192);
      const match = buffer.match(/Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/)?.[1];
      if (match) { clearTimeout(timer); resolve(match); }
    });
  });
  socket = new WebSocket(url);
  await once(socket, 'open', { signal: AbortSignal.timeout(5_000) });
  socket.addEventListener('message', event => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id); clearTimeout(entry.timer);
    if (message.error) entry.reject(new Error('Diagnostic inspector failed.'));
    else entry.resolve(message.result);
  });
  await request('Debugger.enable');
  for (const breakpoint of diagnostic.breakpoints) await request('Debugger.setBreakpointByUrl', breakpoint);
  context = await preparePackagedKeychainContext(socket, { configSource, homeDirectory: appHome, pid: child.pid });
  stage = 'runtime-ready';
  let state;
  for (let index = 0; index < 100; index++) {
    state = await snapshot();
    if (state.servicesObserved === 1 && state.managerGuarded === 1 && state.guardInstalled) break;
    await wait(100);
  }
  context.assertReady();
  assert.equal(state.servicesObserved, 1); assert.equal(state.managerGuarded, 1); assert.equal(state.guardInstalled, true);
  stage = 'credential-readiness';
  assert.equal(await evaluate(diagnostic.start), true);
  const end = Date.now() + 45_000;
  do {
    state = await snapshot();
    if (packagedCredentialPreflightSettled(state)) break;
    await wait(250);
  } while (Date.now() < end);
  console.log('CHATGPT_PREFLIGHT_STATE ' + JSON.stringify(state));
  assert.equal(packagedCredentialPreflightSettled(state), true);
  assert.equal(state.generationBlocked, 0);
  assert.equal(state.otherBlocked, 0);
  assert.equal(state.probeSucceeded, true);
  assert.ok(state.nativeStarted > 0);
  assert.equal(state.nativeObserversInstalled, 1);
  assert.equal(state.nativeErrorsObserved, 0);
  assert.equal(state.nativeMutationBlocked, 0);
  assert.equal(state.nativeStarted, state.nativeCompleted);
  assert.equal(state.nativeRejected, 0);
  assert.equal(state.authBlocked, 0);
  console.log('CHATGPT_CREDENTIAL_PREFLIGHT_PASS no model task submitted; guarded credential readiness only');
} catch (error) {
  console.error(`CHATGPT_CREDENTIAL_PREFLIGHT_BLOCKED stage=${stage} harnessFailure=${packagedDiagnosticFailureClass(error)}`);
  if (socket?.readyState === WebSocket.OPEN && diagnostic) {
    try { console.log('CHATGPT_PREFLIGHT_FINAL_STATE ' + JSON.stringify(await snapshot())); }
    catch { console.error('CHATGPT_PREFLIGHT_SNAPSHOT_UNAVAILABLE'); }
  }
  process.exitCode = 1;
} finally {
  context?.close();
  socket?.close();
  for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('Diagnostic closed.')); }
  pending.clear();
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    try {
      const exited = once(child, 'exit', { signal: AbortSignal.timeout(8_000) });
      child.kill('SIGTERM');
      const [code, signal] = await exited;
      graceful = code === 0 && signal === null;
    } catch {}
    if (child.exitCode === null && child.signalCode === null) {
      try { const exited = once(child, 'exit', { signal: AbortSignal.timeout(5_000) }); child.kill('SIGKILL'); await exited; }
      catch { process.exitCode = 1; }
    }
  }
  clearTimeout(deadline);
  await rm(root, { recursive: true, force: true });
  const exited = !child || child.exitCode !== null || child.signalCode !== null;
  console.log(`CHATGPT_PREFLIGHT_CLEANUP processExited=${exited} graceful=${graceful} fixtureRemoved=true`);
  if (!exited || !graceful) process.exitCode = 1;
}
