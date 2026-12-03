// Live modes opt into LM Studio. The invalid-messages variant alters only the forwarded test request.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { getDragonsConfigPath, saveDragonsConfig } from '../dist/config.js';
import { requestDesktopQuit } from '../tests/acceptance/desktop-acceptance.mjs';
import { checkAutomationErrors, liveModel, rejectLiveRequest } from '../tests/acceptance/packaged-automation-live-errors.mjs';
import { createFilePersistentGoalStore, goalWorkspaceDirectory } from '../dist/persistent-goal-store.js';

const loopLive = process.argv[2] === '--loop-live';
const invalidMessages = process.argv[2] === '--loop-live-invalid-messages';
const loopLiveError = process.argv[2] === '--loop-live-error' || invalidMessages;
const missingModel = 'dragons-acceptance-nonexistent-model';
const loop = process.argv[2] === '--loop' || loopLive || loopLiveError;
const goal = process.argv[2] === '--goal';
const automationErrors = process.argv[2] === '--automation-live-errors';
const probe = { requests: 0, statuses: [], path: undefined };
assert.ok(process.argv.length === (loop || goal || automationErrors ? 4 : 3),
  'Usage: node scripts/verify-desktop-installed-cron.mjs [--loop|--loop-live|--loop-live-error|--loop-live-invalid-messages|--goal|--automation-live-errors] <executable>');
const executable = resolve(process.argv[loop || goal || automationErrors ? 3 : 2]);
const root = await mkdtemp(join(tmpdir(), `dragons-installed-${goal ? 'goal' : loop ? 'loop' : 'cron'}-`));
const home = join(root, 'home');
let child, socket, server, stage = 'setup';
let modelRequests = 0;
let providerStatus;
let missingModelSent = false;
let rejectionNamesModel = false;
let modelError;
let pendingLoopResponse;
const deadline = setTimeout(() => { child?.kill('SIGKILL'); process.exitCode = 1; }, loopLive ? 240_000 : 90_000);

async function launch() {
  const env = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, 'config'), APPDATA: join(home, 'config'),
    LOCALAPPDATA: join(home, 'local'), PATH: process.env.PATH || '', TMPDIR: root, TEMP: root, TMP: root };
  for (const name of ['SystemRoot', 'WINDIR', 'DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'CHROME_DEVEL_SANDBOX']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  child = spawn(executable, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${join(root, 'chromium')}`, `--workspace=${root}`],
    { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'] });
  stage = 'process-readiness';
  const debugging = await new Promise((resolve_, reject) => {
    let buffer = '';
    child.once('error', () => reject(new Error('Packaged executable could not start')));
    child.once('exit', () => reject(new Error('Packaged executable exited before readiness')));
    child.stderr.on('data', (chunk) => {
      buffer = (buffer + chunk).slice(-8192);
      const match = buffer.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/);
      if (match) resolve_(match[1]);
    });
  });
  const origin = debugging.replace(/^ws:/, 'http:');
  stage = 'renderer-discovery';
  let page;
  for (let i = 0; i < 100; i++) {
    const pages = await (await fetch(new URL('/json/list', origin), { signal: AbortSignal.timeout(2000) })).json();
    page = pages.find((entry) => entry.type === 'page' && entry.url.split('#', 1)[0].endsWith('/desktop/ui/index.html'));
    if (page) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.ok(page, 'Packaged local Desktop renderer did not load');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
  let sequence = 0;
  const evaluate = (expression) => new Promise((resolve_, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { socket.removeEventListener('message', receive); reject(new Error('Packaged automation renderer evaluation timed out')); }, 5000);
    function receive(event) {
      const message = JSON.parse(event.data);
      if (message.id !== id) return;
      clearTimeout(timer); socket.removeEventListener('message', receive);
      if (message.error || message.result?.exceptionDetails) reject(new Error('Packaged automation renderer evaluation failed'));
      else resolve_(message.result?.result?.value);
    }
    socket.addEventListener('message', receive);
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
  });
  async function until(expression, timeoutMilliseconds = loopLive ? 60_000 : 10_000) {
    const deadline = Date.now() + timeoutMilliseconds;
    while (Date.now() < deadline) {
      if (await evaluate(expression)) return;
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error('Packaged automation renderer acceptance condition unmet');
  }
  await until('!!document.querySelector("#composer") && !!window.dragons?.request && !document.querySelector("#send").disabled');
  assert.deepEqual(await evaluate('[typeof require, typeof process, typeof window.dragons.request]'), ['undefined', 'undefined', 'function']);
  const send = (text) => evaluate(`document.querySelector('#prompt').value=${JSON.stringify(text)};document.querySelector('#composer').requestSubmit()`);
  async function quit() {
    stage = 'quit';
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(5000) });
    requestDesktopQuit(child, socket, ++sequence);
    const [code, signal] = await exited;
    assert.equal(code, 0);
    assert.equal(signal, null);
    socket.close(); socket = undefined;
    child = undefined;
  }
  return { evaluate, until, send, quit };
}

try {
  await mkdir(home);
  if (loopLive || loopLiveError || automationErrors) {
    const response = await fetch('http://127.0.0.1:1234/v1/models', { signal: AbortSignal.timeout(3_000) });
    assert.equal(response.ok, true, 'LM Studio model endpoint unavailable');
    const models = (await response.json()).data;
    if (loopLiveError && !invalidMessages) assert.ok(!models.some((value) => value.id === missingModel));
    else assert.ok(models.some((value) => value.id === 'qwen3.6-35b-a3b-mlx'));
  }
  if ((loop && !loopLive) || goal || automationErrors) {
    server = createServer(async (request, response) => {
      try {
        if (loopLiveError) modelRequests += 1;
        assert.equal(request.url, '/v1/chat/completions');
        assert.equal(request.method, 'POST');
        assert.equal(request.headers.authorization, undefined);
        let body = '';
        for await (const chunk of request) {
          body += chunk;
          assert.ok(body.length < 256_000, 'Unbounded model request');
        }
        const payload = JSON.parse(body);
        if (automationErrors) {
          const status = await rejectLiveRequest(payload, probe);
          response.writeHead(status, { 'content-type': 'application/json' }).end('{}');
          return;
        }
        if (loopLiveError) {
          assert.equal(modelRequests, 1, 'Unexpected replay');
          missingModelSent = payload.model === missingModel;
          assert.equal(payload.model, invalidMessages ? 'qwen3.6-35b-a3b-mlx' : missingModel);
          const upstream = await fetch('http://127.0.0.1:1234/v1/chat/completions', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: invalidMessages ? JSON.stringify({ ...payload, messages: 'invalid' }) : body,
            redirect: 'error', signal: AbortSignal.timeout(10_000),
          });
          providerStatus = upstream.status;
          if (![400, 404, 422].includes(providerStatus)) {
            await upstream.body?.cancel();
            throw new Error('Missing model not rejected');
          }
          const errorBody = await upstream.text();
          rejectionNamesModel = errorBody.includes(missingModel);
          if (!invalidMessages) assert.ok(rejectionNamesModel, 'Provider rejection must identify the missing model');
          response.writeHead(providerStatus, { 'content-type': 'application/json' }).end(errorBody);
          return;
        }
        const names = payload.tools?.map((tool) => tool.function.name) ?? [];
        assert.ok(names.includes('read_file'));
        const readTools = new Set(['list_directory', 'read_file', 'search_files', 'grep', 'project_info',
          'list_symbols', 'find_symbol', 'find_references', 'suggest_tests', 'review_changes', 'git_status', 'git_diff', 'git_log']);
        assert.ok(names.every((name) => readTools.has(name)), 'Unattended model received an unexpected tool');
        modelRequests += 1;
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        if (loop && !loopLive && modelRequests === 2) {
          // Keep the second scheduled turn open until the packaged client cancels it.
          response.flushHeaders();
          pendingLoopResponse = response;
          return;
        }
        response.end(`data: ${JSON.stringify({ id: 'fixture-automation', choices: [{ index: 0, delta: { role: 'assistant', content: goal ? 'goal fixture report' : 'verified read-only timer' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
      } catch (error) {
        modelError = error;
        response.writeHead(400).end();
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  }
  const address = server?.address();
  await saveDragonsConfig({ provider: 'local', model: invalidMessages || loopLive || automationErrors ? liveModel : loopLiveError ? missingModel : 'fixture',
    ...(loopLive ? { localEndpoint: 'http://127.0.0.1:1234/v1' }
      : address && typeof address !== 'string' ? { localEndpoint: `http://127.0.0.1:${address.port}/v1` } : {}),
  }, getDragonsConfigPath({ homeDirectory: home }));
  const first = await launch();
  if (automationErrors) {
    await checkAutomationErrors({ first, launch, setStage: (name) => { stage = name; }, probe });
    assert.equal(modelError, undefined);
    console.log('DESKTOP_INSTALLED_AUTOMATION_LIVE_ERRORS_PASS cron/goal/worker/batch HTTP 400; READ-only; 4 requests; 0 restart replay');
  } else if (goal) {
    stage = 'goal-create';
    await first.evaluate('document.querySelector("#create").click()');
    await first.until('!document.querySelector("#send").disabled && !!document.querySelector("#resume-id").value');
    const sessionId = await first.evaluate('document.querySelector("#resume-id").value');
    await first.send(`/goal add 2 ${new Date(Date.now() + 3_600_000).toISOString()} -- Review workspace state -- User verifies the report`);
    await first.until('document.querySelector("#messages").textContent.includes("Goal created:") && !document.querySelector("#send").disabled');
    const id = await first.evaluate('document.querySelector("#messages").textContent.match(/Goal created: ([0-9a-f-]{36})/)?.[1]');
    assert.match(id, /^[0-9a-f-]{36}$/);
    const goalDirectory = goalWorkspaceDirectory(join(dirname(getDragonsConfigPath({ homeDirectory: home })), 'goals'), await realpath(root));
    const store = createFilePersistentGoalStore(goalDirectory);
    assert.equal((await store.load(id))?.turnsUsed, 0);
    assert.equal(modelRequests, 0);
    stage = 'goal-run';
    await first.send(`/goal run ${id}`);
    await first.until('document.querySelector("#messages").textContent.includes("goal fixture report") && !document.querySelector("#send").disabled');
    assert.equal(modelError, undefined);
    assert.equal(modelRequests, 1);
    assert.equal((await store.load(id))?.state, 'ready');
    assert.equal((await store.load(id))?.turnsUsed, 1);
    assert.doesNotMatch(await readFile(join(goalDirectory, `${id}.json`), 'utf8'), /goal fixture report/);
    await first.quit();
    stage = 'goal-restart';
    const second = await launch();
    await second.evaluate(`document.querySelector('#resume-id').value=${JSON.stringify(sessionId)};document.querySelector('#resume').click()`);
    await second.until('!document.querySelector("#send").disabled && document.querySelector("#status").textContent !== "No session"');
    await second.send(`/goal status ${id}`);
    await second.until(`document.querySelector('#messages').textContent.includes(${JSON.stringify(`${id}: ready; turns: 1/2`)}) && !document.querySelector('#send').disabled`);
    assert.equal(modelRequests, 1, 'Restart must not replay the goal turn');
    await second.send(`/goal complete ${id}`);
    await second.until(`document.querySelector('#messages').textContent.includes(${JSON.stringify(`${id}: completed; turns: 1/2`)}) && !document.querySelector('#send').disabled`);
    assert.equal((await store.load(id))?.state, 'completed');
    assert.equal(await second.evaluate('document.querySelector("#error").textContent'), '');
    await second.quit();
    assert.equal(modelRequests, 1);
    console.log('DESKTOP_INSTALLED_GOAL_PASS packaged host / sandbox / profile store / READ-only turn / restart no replay / user completion');
  } else if (loopLiveError) {
    stage = 'live-error-turn';
    await first.evaluate('document.querySelector("#create").click()');
    await first.until('!document.querySelector("#send").disabled && !!document.querySelector("#resume-id").value');
    const sessionId = await first.evaluate('document.querySelector("#resume-id").value');
    await first.send('/loop start 1 3 -- Reply only OK without tools');
    await first.until('document.querySelector("#messages").textContent.includes("Loop started (READ-only") && !document.querySelector("#send").disabled');
    const end = Date.now() + 20_000;
    let stopped = false;
    do {
      await new Promise((done) => setTimeout(done, 300));
      await first.send('/loop status');
      await first.until('!document.querySelector("#send").disabled');
      stopped = await first.evaluate('document.querySelector("#messages").lastElementChild?.textContent.includes("stopped; completed: 0; active: false; failures: 1; last report: none")');
    } while (!stopped && !modelError && Date.now() < end);
    assert.ok(!modelError && stopped && modelRequests === 1);
    await new Promise((done) => setTimeout(done, 2200));
    await first.quit();
    stage = 'live-error-restart';
    const second = await launch();
    await second.evaluate(`document.querySelector('#resume-id').value=${JSON.stringify(sessionId)};document.querySelector('#resume').click()`);
    await second.until('!document.querySelector("#send").disabled && document.querySelector("#status").textContent !== "No session"');
    await second.send('/loop status');
    await second.until('document.querySelector("#messages").lastElementChild?.textContent.includes("No Loop/Heartbeat for this session.")');
    await new Promise((done) => setTimeout(done, 2200));
    await second.quit();
    assert.ok(!modelError && modelRequests === 1);
    console.log(`DESKTOP_INSTALLED_LOOP_LIVE_ERROR_PASS input=${invalidMessages ? 'invalid-messages' : 'missing-model'} providerHTTP=${providerStatus} requests=1 failures=1 completed=0 restartReplay=0`);
  } else if (loop) {
    stage = 'loop-create';
    await first.evaluate('document.querySelector("#create").click()');
    await first.until('!document.querySelector("#send").disabled && !!document.querySelector("#resume-id").value');
    const sessionId = await first.evaluate('document.querySelector("#resume-id").value');
    await first.send('/loop start 1 1 -- Read workspace status');
    await first.until('document.querySelector("#messages").textContent.includes("Loop started (READ-only") && !document.querySelector("#send").disabled');
    if (!loopLive) await new Promise((resolve_, reject) => {
      const started = Date.now();
      const poll = () => modelRequests > 0 ? resolve_() : Date.now() - started > 10_000 ? reject(new Error('Packaged scheduled model run did not start')) : setTimeout(poll, 100);
      poll();
    });
    let completed = false;
    const stopAt = Date.now() + (loopLive ? 150_000 : 20_000);
    while (Date.now() < stopAt && !completed) {
      await first.send('/loop status');
      await first.until('!document.querySelector("#send").disabled');
      completed = await first.evaluate(`(() => {
        const text = document.querySelector('#messages').lastElementChild?.textContent || '';
        return text.includes('stopped; completed: 1') &&
          ${loopLive ? "!text.includes('last report: none')" : "text.includes('verified read-only timer')"};
      })()`);
      if (!completed) await new Promise((done) => setTimeout(done, loopLive ? 1_000 : 100));
    }
    assert.equal(completed, true, 'Scheduled model run did not finish');
    if (!loopLive) {
      assert.equal(modelRequests, 1);
      stage = 'loop-cancel-active-request';
      await first.send('/loop start 1 1 -- Read workspace status');
      const deadline = Date.now() + 10_000;
      while (!pendingLoopResponse && Date.now() < deadline) await new Promise((done) => setTimeout(done, 50));
      assert.ok(pendingLoopResponse && !pendingLoopResponse.destroyed, 'Expected an active scheduled request');
      await Promise.all([
        once(pendingLoopResponse, 'close', { signal: AbortSignal.timeout(5_000) }),
        first.send('/loop stop'),
      ]);
      assert.equal(pendingLoopResponse.writableEnded, false, 'The server must not finish the cancelled turn');
      await first.until('document.querySelector("#messages").textContent.includes("Loop/Heartbeat stopped.") && !document.querySelector("#send").disabled');
      assert.equal(modelRequests, 2);
    }
    await first.quit();
    stage = 'loop-restart';
    const second = await launch();
    await second.evaluate(`document.querySelector('#resume-id').value=${JSON.stringify(sessionId)};document.querySelector('#resume').click()`);
    await second.until('!document.querySelector("#send").disabled');
    await second.send('/loop status');
    await second.until('document.querySelector("#messages").textContent.includes("No Loop/Heartbeat for this session.") && !document.querySelector("#send").disabled');
    await second.send('/heartbeat start 3600 3600 2 -- Read workspace status');
    await second.until('document.querySelector("#messages").textContent.includes("Heartbeat started (READ-only") && !document.querySelector("#send").disabled');
    await second.send('/heartbeat stop');
    await second.until('document.querySelector("#messages").textContent.includes("Loop/Heartbeat stopped.") && !document.querySelector("#send").disabled');
    assert.equal(await second.evaluate('document.querySelector("#error").textContent'), '');
    await second.quit();
    if (!loopLive) assert.equal(modelRequests, 2, 'Restart and stopped heartbeat must not replay either run');
    console.log(loopLive
      ? 'DESKTOP_INSTALLED_LOOP_LIVE_PASS packaged host / sandbox / scheduled LM Studio READ-only turn / no restart replay / heartbeat stop'
      : 'DESKTOP_INSTALLED_LOOP_PASS packaged host / sandbox / timed READ-only turn / active request cancelled / no restart replay / heartbeat stop');
  } else {
    stage = 'create';
    await first.send(`/cron once ${new Date(Date.now() + 3_600_000).toISOString()} -- Read workspace status`);
    await first.until('document.querySelector("#messages").textContent.includes("Cron task created:") && !document.querySelector("#send").disabled');
    const id = await first.evaluate('document.querySelector("#messages").textContent.match(/Cron task created: ([0-9a-f-]{36})/)?.[1]');
    assert.match(id, /^[0-9a-f-]{36}$/);
    await first.quit();
    const second = await launch();
    stage = 'restart-recovery';
    await second.send('/cron list');
    await second.until(`document.querySelector('#messages').textContent.includes(${JSON.stringify(`${id} [active]`)}) && !document.querySelector('#send').disabled`);
    await second.send(`/cron remove ${id}`);
    await second.until('document.querySelector("#messages").textContent.includes("Cron task removed:") && !document.querySelector("#send").disabled');
    assert.equal(await second.evaluate('document.querySelector("#error").textContent'), '');
    await second.quit();
    console.log('DESKTOP_INSTALLED_CRON_PASS packaged local host / sandbox / create / restart recovery / remove / quit');
  }
} catch (error) {
  process.exitCode = 1;
  if (loopLiveError) console.error(`requests=${modelRequests} missingModelSent=${missingModelSent} providerHTTP=${providerStatus ?? 'none'} rejectionNamesModel=${rejectionNamesModel}`);
  const reason = error instanceof Error && /^(Packaged local Desktop renderer did not load|Packaged executable exited before readiness|Packaged executable could not start|Packaged automation renderer acceptance condition unmet)$/.test(error.message)
    ? error.message : error instanceof Error ? error.name : 'unknown';
  console.error(`DESKTOP_INSTALLED_${goal ? 'GOAL' : loop ? 'LOOP' : 'CRON'}_FAILED stage=${stage} reason=${reason} exit=${child?.exitCode ?? 'none'} signal=${child?.signalCode ?? 'none'} (raw process output suppressed)`);
} finally {
  clearTimeout(deadline);
  socket?.close();
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    try { const exited = once(child, 'exit', { signal: AbortSignal.timeout(5000) }); child.kill('SIGKILL'); await exited; }
    catch { process.exitCode = 1; }
  }
  if (server) await new Promise((resolve_) => server.close(resolve_));
  await rm(root, { recursive: true, force: true });
}
