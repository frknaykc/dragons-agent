// Actual Electron window + production preload/renderer; deterministic local model only.
import { app } from 'electron';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readFile, access, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { openDesktop } from '../desktop/main.mjs';
import { createDragonsRuntime } from '../dist/runtime.js';
import { createProviderRegistry } from '../dist/provider/registry.js';
import { createSessionStore } from '../dist/session-store.js';
import { AgentRunCancelledError } from '../dist/agent.js';
import { randomBytes } from 'node:crypto';
import { createSharedRuntimeHost } from '../dist/shared-runtime.js';
import { startRemoteServer } from '../dist/remote/server.js';
import { connectRemoteRuntime } from '../dist/remote/runtime.js';
import { TuiController } from '../dist/tui/controller.js';
import { saveDragonsConfig } from '../dist/config.js';
import { createDesktopRuntime } from '../dist/desktop/host.js';
import { createDragonsProfileStore } from '../dist/profiles.js';
import { createFilePersistentGoalStore, goalWorkspaceDirectory } from '../dist/persistent-goal-store.js';

function pdfFixture(text) {
  const stream = `BT /F1 12 Tf 50 750 Td (${text}) Tj ET\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let data = '%PDF-1.4\n';
  const positions = [0];
  for (const [i, object] of objects.entries()) {
    positions.push(Buffer.byteLength(data));
    data += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(data);
  data += `xref\n0 ${positions.length}\n0000000000 65535 f \n`;
  for (const offset of positions.slice(1)) data += `${String(offset).padStart(10, '0')} 00000 n \n`;
  return Buffer.from(`${data}trailer\n<< /Size ${positions.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

async function smoke() {
app.on('window-all-closed', () => {}); // Verify asynchronous cleanup before explicit app.exit.
const root = await mkdtemp(join(tmpdir(), 'dragons-desktop-smoke-'));
let desktop;
let sharedHost;
let server;
let tui;
let goalServer;
const shared = process.argv.includes('--shared');
const visual = process.argv.includes('--visual');
const cron = process.argv.includes('--cron');
const loop = process.argv.includes('--loop');
const goal = process.argv.includes('--goal');
const files = process.argv.includes('--files');
const panes = process.argv.includes('--panes');
let goalModelRequests = 0;
let goalModelError;
let fileModelRequests = 0;
let fileModelError;
let waiting = 0;
let cancellations = 0;
const deadline = setTimeout(() => { console.error('DESKTOP_SMOKE_TIMEOUT'); app.exit(1); }, visual ? 180000 : 25000);
try {
  await mkdir(join(root, 'electron-user-data'));
  app.setPath('userData', join(root, 'electron-user-data'));
  console.log('GUI_SMOKE waiting for Electron readiness');
  await app.whenReady();
  console.log('GUI_SMOKE Electron ready');
  if (cron || loop || goal || files || panes) {
    const configPath = join(root, 'config.json');
    const profile = await createDragonsProfileStore({ configPath }).create('automation-gui-fixture');
    if (goal || files) {
      goalServer = createServer(async (request, response) => {
        try {
          assert.equal(request.url, '/v1/chat/completions');
          assert.equal(request.method, 'POST');
          assert.equal(request.headers.authorization, undefined);
          let body = '';
          for await (const chunk of request) {
            body += chunk;
            assert.ok(body.length < 256_000);
          }
          const parsed = JSON.parse(body);
          if (files) {
            assert.equal(fileModelRequests, 0, 'Only one explicit Files submission is expected');
            const content = parsed.messages?.filter((message) => message.role === 'user').map((message) => message.content).join('\n');
            assert.match(content, /@file\(note\.txt\)/);
            assert.match(content, /Inline context attachments/);
            assert.match(content, /Workspace text preview/);
            fileModelRequests += 1;
          } else {
            const names = parsed.tools?.map((tool) => tool.function.name) ?? [];
            assert.ok(names.includes('read_file'));
            const readTools = new Set(['list_directory', 'read_file', 'search_files', 'grep', 'project_info',
              'list_symbols', 'find_symbol', 'find_references', 'suggest_tests', 'review_changes', 'git_status', 'git_diff', 'git_log']);
            assert.ok(names.every((name) => readTools.has(name)), 'Goal turn was offered a non-READ tool');
            goalModelRequests += 1;
          }
          response.writeHead(200, { 'content-type': 'text/event-stream' });
          response.end(`data: ${JSON.stringify({ id: 'fixture-context', choices: [{ index: 0, delta: { role: 'assistant', content: files ? 'context fixture report' : 'goal fixture report' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
        } catch (error) { if (files) fileModelError = error; else goalModelError = error; response.writeHead(400).end(); }
      });
      goalServer.listen(0, '127.0.0.1');
      await once(goalServer, 'listening');
    }
    const address = goalServer?.address();
    await saveDragonsConfig({ provider: 'local', model: 'fixture',
      ...(address && typeof address !== 'string' ? { localEndpoint: `http://127.0.0.1:${address.port}/v1` } : {}),
    }, profile.configPath);
    desktop = await openDesktop(await createDesktopRuntime(root, { configPath, profileName: profile.name }));
    const js = (source) => desktop.window.webContents.executeJavaScript(source);
    const until = async (source) => {
      for (let i = 0; i < 150; i++) {
        if (await js(source)) return;
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      throw new Error(`GUI condition unmet: ${source}`);
    };
    await until('document.querySelector("#send") && !document.querySelector("#send").disabled');
    const preferences = desktop.window.webContents.getLastWebPreferences();
    assert.equal(preferences.sandbox, true);
    assert.equal(preferences.contextIsolation, true);
    assert.equal(preferences.nodeIntegration, false);
    const send = async (text) => js(`document.querySelector('#prompt').value=${JSON.stringify(text)}; document.querySelector('#composer').requestSubmit()`);
    if (files) {
      await writeFile(join(root, 'note.txt'), 'Workspace text preview');
      await writeFile(join(root, 'tiny.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLytQAAAABJRU5ErkJggg==', 'base64'));
      await writeFile(join(root, 'page.pdf'), pdfFixture('Workspace PDF preview'));
      await writeFile(join(root, '.env'), 'private fixture');
      await js('window.dispatchEvent(new CustomEvent("dragons:navigate-pane", { detail:"files", cancelable:true }))');
      await until('document.querySelector("#files-status").textContent.includes("entries")');
      const names = await js('Array.from(document.querySelectorAll("#files-list .file-entry"), button => button.dataset.fileName)');
      assert.ok(names.some((name) => name.includes('note.txt')));
      assert.ok(names.some((name) => name.includes('tiny.png')));
      assert.ok(names.some((name) => name.includes('page.pdf')));
      assert.ok(!names.some((name) => name.includes('.env')));
      const preview = async (name) => js(`Array.from(document.querySelectorAll('#files-list .file-entry')).find(button => button.dataset.fileName === ${JSON.stringify(name)}).click()`);
      await preview('note.txt');
      await until('document.querySelector("#file-preview").textContent === "Workspace text preview"');
      await preview('tiny.png');
      await until('!document.querySelector("#image-preview").hidden && document.querySelector("#image-preview").src.startsWith("data:image/png;base64,")');
      assert.equal(await js('document.querySelector("#file-preview").textContent'), '');
      await preview('page.pdf');
      await until('document.querySelector("#file-preview").textContent.includes("Workspace PDF preview")');
      assert.equal(await js('document.querySelector("#image-preview").hidden'), true);
      assert.equal(await js('document.querySelectorAll("#files-pane iframe, #files-pane object, #files-pane embed").length'), 0);
      assert.equal(await js('document.querySelector("#context-file").disabled'), true);
      await js('document.querySelector("#create").click()');
      await until('!document.querySelector("#send").disabled && !!document.querySelector("#resume-id").value');
      await js('document.querySelector("#files-refresh").click()');
      await until('document.querySelector("#files-status").textContent.includes("entries")');
      await preview('note.txt');
      await until('!document.querySelector("#context-file").disabled');
      await js('document.querySelector("#context-file").click()');
      assert.equal(await js('document.querySelector("#prompt").value'), '@file(note.txt) ');
      assert.equal(await js('document.querySelectorAll("#messages .chat-message").length'), 0);
      assert.equal(fileModelRequests, 0, 'Selecting text context must not call a model');
      await send('@file(note.txt) Summarize this file.');
      await until('document.querySelector("#messages").textContent.includes("context fixture report") && !document.querySelector("#send").disabled');
      assert.equal(fileModelRequests, 1);
      assert.equal(fileModelError, undefined);
      assert.equal(await js('document.querySelector("#error").textContent'), '');
      await preview('note.txt');
      await until('!document.querySelector("#context-file").disabled');
      await js('document.querySelector("#context-file").click()');
      assert.equal(await js('document.querySelector("#prompt").value'), '@file(note.txt) ');
      await writeFile(join(root, 'note.txt'), 'x'.repeat(20_000));
      await js('document.querySelector("#composer").requestSubmit()');
      await until('document.querySelector("#error").textContent === "Desktop run failed." && !document.querySelector("#send").disabled');
      assert.equal(fileModelRequests, 1, 'A changed oversized file must be rejected before contacting the model');
      assert.equal(await js('document.querySelector("#status").textContent'), 'Ready');
      assert.equal(await js('document.querySelectorAll("#messages .user").length'), 2);
      await preview('tiny.png');
      await until('!document.querySelector("#context-file").disabled');
      await js('document.querySelector("#context-file").click()');
      assert.equal(await js('document.querySelector("#prompt").value'), '@image(tiny.png) ');
      assert.equal(fileModelRequests, 1, 'Selecting image context must not call a model');
      await js('document.querySelector("#composer").requestSubmit()');
      await until('document.querySelector("#error").textContent === "Desktop run failed." && !document.querySelector("#send").disabled');
      assert.equal(fileModelRequests, 1, 'A model without image input must reject before contacting the provider');
      assert.equal(fileModelError, undefined);
      await js(`(() => {
        const entry = [...document.querySelectorAll('.file-entry')].find(item => item.textContent.includes('tiny.png'));
        const transfer = new DataTransfer();
        entry.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
        document.querySelector('#composer').dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }));
        document.querySelector('#composer').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      })()`);
      await until('document.querySelector("#prompt").value === "@image(tiny.png) "');
      await js(`(() => {
        const transfer = new DataTransfer(); transfer.setData('text/plain', '../.env');
        document.querySelector('#composer').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      })()`);
      assert.equal(await js('document.querySelector("#prompt").value'), '@image(tiny.png) ');
      assert.equal(fileModelRequests, 1, 'Internal and external drops must not contact the model');
      await desktop.close();
      console.log('DESKTOP_FILES_GUI_SMOKE_PASS isolated profile / local Files / explicit text send to local fixture / changed file rejected before model / image draft and incapable-model rejection / internal drop and external drop ignored / PDF text / private path excluded');
      return;
    }
    if (panes) {
      await js('document.querySelector("#create").click()');
      await until('!document.querySelector("#send").disabled && !!document.querySelector("#resume-id").value');
      const sessionId = await js('document.querySelector("#resume-id").value');
      assert.equal(await js('document.querySelector(".pane-tabs").getAttribute("role")'), 'tablist');
      await js('document.querySelector(".sidebar-destinations [data-slot=collapsible-trigger]").click()');
      await js('document.querySelector("#tab-files").focus()');
      await js('document.querySelector("#tab-files").dispatchEvent(new KeyboardEvent("keydown", {key:"ArrowDown",bubbles:true}))');
      await until('document.querySelector("#tab-git").getAttribute("aria-selected") === "true"');
      const checks = [
        ['files', 'files-status', 'entries'],
        ['git', 'git-status', 'unavailable'], // The fixture workspace is not a Git repository.
        ['sessions', 'sessions-status', 'saved sessions'],
        ['profiles', 'profiles-status', 'running: automation-gui-fixture'],
        ['tasks', 'tasks-status', 'background tasks in this session'],
        ['mcp', 'mcp-status', 'configured servers'],
        ['providers', 'providers-status', 'connected providers'],
        ['skills', 'skills-status', 'local skills'],
        ['automation', 'automation-status', 'scheduled tasks'],
        ['memory', 'memory-status', 'memory entries'],
      ];
      for (const [name, statusId, expected] of checks) {
        await js(`window.dispatchEvent(new CustomEvent("dragons:navigate-pane", { detail:${JSON.stringify(name)}, cancelable:true }))`);
        await until(`document.querySelector(${JSON.stringify(`#${statusId}`)}).textContent.includes(${JSON.stringify(expected)})`);
        assert.equal(await js(`document.querySelector(${JSON.stringify(`#tab-${name}`)}).getAttribute('aria-selected')`), 'true');
        assert.equal(await js(`document.querySelector(${JSON.stringify(`#${name}-pane`)}).hidden`), false);
      }
      await js('window.dispatchEvent(new CustomEvent("dragons:navigate-pane", { detail:"git", cancelable:true }))');
      await js('document.querySelector("#git-worktrees-refresh").click()');
      await until('document.querySelector("#git-worktrees-status").textContent.includes("unavailable")');
      assert.equal(await js('document.querySelector("#git-worktrees-list").children.length'), 0);
      await until(`document.querySelector('#sessions-list').textContent.includes(${JSON.stringify(sessionId)})`);
      assert.equal(await js('document.querySelector("#error").textContent'), '');
      await desktop.close();
      console.log('DESKTOP_PANES_GUI_SMOKE_PASS isolated profile / tabs / keyboard / local statuses / session and profile scope / no model call');
      return;
    }
    if (loop) {
      await js('document.querySelector("#create").click()');
      await until('!document.querySelector("#send").disabled && !!document.querySelector("#resume-id").value');
      const sessionId = await js('document.querySelector("#resume-id").value');
      await send('/loop start 3600 2 -- Read workspace status');
      await until('document.querySelector("#messages").textContent.includes("Loop started (READ-only") && !document.querySelector("#send").disabled');
      await send('/loop status');
      await until('document.querySelector("#messages").textContent.includes("Loop/Heartbeat: running; completed: 0") && !document.querySelector("#send").disabled');
      await send('/loop stop');
      await until('document.querySelector("#messages").textContent.includes("Loop/Heartbeat stopped.") && !document.querySelector("#send").disabled');
      await send('/heartbeat start 3600 3600 2 -- Read workspace status');
      await until('document.querySelector("#messages").textContent.includes("Heartbeat started (READ-only") && !document.querySelector("#send").disabled');
      await js('document.querySelector("#create").click()');
      await until(`!document.querySelector('#send').disabled && document.querySelector('#resume-id').value !== ${JSON.stringify(sessionId)}`);
      await send('/heartbeat status');
      await until('document.querySelector("#messages").textContent.includes("No Loop/Heartbeat for this session.") && !document.querySelector("#send").disabled');
      assert.equal(await js('document.querySelector("#error").textContent'), '');
      await desktop.close();
      console.log('DESKTOP_LOOP_GUI_SMOKE_PASS sandbox / composer loop-start-status-stop / heartbeat / session-switch cleanup / no provider call');
      return;
    }
    if (goal) {
      await js('document.querySelector("#create").click()');
      await until('!document.querySelector("#send").disabled && !!document.querySelector("#resume-id").value');
      const sessionId = await js('document.querySelector("#resume-id").value');
      await send(`/goal add 2 ${new Date(Date.now() + 3_600_000).toISOString()} -- Review workspace state -- User verifies the report`);
      await until('document.querySelector("#messages").textContent.includes("Goal created:") && !document.querySelector("#send").disabled');
      const id = await js('document.querySelector("#messages").textContent.match(/Goal created: ([0-9a-f-]{36})/)?.[1]');
      assert.match(id, /^[0-9a-f-]{36}$/);
      const store = createFilePersistentGoalStore(goalWorkspaceDirectory(join(dirname(profile.configPath), 'goals'), await realpath(root)));
      assert.equal((await store.load(id))?.turnsUsed, 0);
      assert.equal(goalModelRequests, 0, 'Creating a goal must not call a model');
      await send(`/goal pause ${id}`);
      await until(`document.querySelector('#messages').textContent.includes(${JSON.stringify(`${id}: paused; turns: 0/2`)}) && !document.querySelector('#send').disabled`);
      assert.equal((await store.load(id))?.state, 'paused');
      await send(`/goal resume ${id}`);
      await until(`document.querySelector('#messages').textContent.includes(${JSON.stringify(`${id}: ready; turns: 0/2`)}) && !document.querySelector('#send').disabled`);
      assert.equal((await store.load(id))?.state, 'ready');
      await send(`/goal run ${id}`);
      await until('document.querySelector("#messages").textContent.includes("goal fixture report") && !document.querySelector("#send").disabled');
      assert.equal(goalModelError, undefined);
      assert.equal(goalModelRequests, 1);
      assert.equal((await store.load(id))?.state, 'ready', 'Model text is not a completion verdict');
      assert.equal((await store.load(id))?.turnsUsed, 1);
      assert.doesNotMatch(await readFile(join(goalWorkspaceDirectory(join(dirname(profile.configPath), 'goals'), await realpath(root)), `${id}.json`), 'utf8'), /goal fixture report/);
      await desktop.close();
      desktop = await openDesktop(await createDesktopRuntime(root, { configPath, profileName: profile.name }));
      await until('document.querySelector("#resume-id") && !document.querySelector("#send").disabled');
      await js(`document.querySelector('#resume-id').value=${JSON.stringify(sessionId)};document.querySelector('#resume').click()`);
      await until('!document.querySelector("#send").disabled && document.querySelector("#status").textContent !== "No session"');
      await send(`/goal status ${id}`);
      await until(`document.querySelector('#messages').textContent.includes(${JSON.stringify(`${id}: ready; turns: 1/2`)}) && !document.querySelector('#send').disabled`);
      assert.equal(goalModelRequests, 1, 'Restart must not replay a goal turn');
      await send(`/goal complete ${id}`);
      await until(`document.querySelector('#messages').textContent.includes(${JSON.stringify(`${id}: completed; turns: 1/2`)}) && !document.querySelector('#send').disabled`);
      assert.equal((await store.load(id))?.state, 'completed');
      assert.equal(await js('document.querySelector("#error").textContent'), '');
      await desktop.close();
      console.log('DESKTOP_GOAL_GUI_SMOKE_PASS sandbox / profile store / explicit READ-only turn / restart no replay / user completion');
      return;
    }
    const at = new Date(Date.now() + 3_600_000).toISOString();
    await send(`/cron once ${at} -- Read workspace status`);
    await until('document.querySelector("#messages").textContent.includes("Cron task created:") && !document.querySelector("#send").disabled');
    const id = await js('document.querySelector("#messages").textContent.match(/Cron task created: ([0-9a-f-]{36})/)?.[1]');
    assert.match(id, /^[0-9a-f-]{36}$/);
    await send('/cron list');
    await until(`document.querySelector('#messages').textContent.includes(${JSON.stringify(`${id} [active]`)}) && !document.querySelector('#send').disabled`);
    await send(`/cron remove ${id}`);
    await until('document.querySelector("#messages").textContent.includes("Cron task removed:")');
    assert.equal(await js('document.querySelector("#error").textContent'), '');
    assert.equal(await js('document.querySelector("#status").textContent'), 'No session');
    await desktop.close();
    console.log('DESKTOP_CRON_GUI_SMOKE_PASS sandbox / host-owned scheduler / composer create-list-remove / no provider call');
    return;
  }
  const providers = createProviderRegistry([{
    id: 'fixture', label: 'Local GUI fixture', defaultModel: 'gui', credentialRequirement: 'none',
    capabilities: { streaming: true, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ async respond(request, delta) {
      if (request.task === 'wait') await new Promise((_resolve, reject) => {
        waiting++;
        const abort = () => { waiting--; cancellations++; reject(new AgentRunCancelledError()); };
        if (request.signal?.aborted) abort(); else request.signal?.addEventListener('abort', abort, { once: true });
      });
      if (request.task === 'write' && !request.toolOutputs.length) return { responseId: 'tool', text: '', toolCalls: [{ callId: 'gui-write', name: 'fixture_write', arguments: '{}' }] };
      const text = request.task === 'write' ? 'WRITE FINISHED' : request.task === 'resume-check' ? (request.conversationResponseId ? 'RESUME OK' : 'NO CONTINUATION') : 'GUI stream <img src=x onerror="window.executed=true">';
      delta?.(text);
      return { responseId: 'gui-done', text, textWasStreamed: true, toolCalls: [] };
    } }),
  }]);
  const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: providers,
    defaultModel: 'configured-gui-model',
    sessionStore: createSessionStore(join(root, 'sessions'), { providerIds: providers.ids() }),
    memoryDirectory: join(root, 'memory'), skillsDirectory: join(root, 'skills'),
    tools: [{ name: 'fixture_write', description: 'Isolated GUI sentinel', operation: 'WRITE', inputSchema: { type: 'object', properties: {} },
      execute: async () => { await writeFile(join(root, 'approved.txt'), 'approved'); return { ok: true, output: 'written' }; } }],
  });
  let desktopRuntime = runtime;
  if (shared) {
    sharedHost = createSharedRuntimeHost(runtime);
    const token = randomBytes(32).toString('base64url');
    server = await startRemoteServer({ principals: [{ id: 'fixture-owner', token }], maxConnectionsPerPrincipal: 8,
      createRuntime: async (_principal, id) => sharedHost.connect(id) });
    desktopRuntime = await connectRemoteRuntime({ url: server.url, token });
    tui = new TuiController(await connectRemoteRuntime({ url: server.url, token }));
  }
  desktop = await openDesktop(desktopRuntime);
  console.log('GUI_SMOKE window loaded');
  const js = (source) => desktop.window.webContents.executeJavaScript(source);
  const until = async (source) => { for (let i = 0; i < (visual ? 3000 : 150); i++) { if (await js(source)) return; await new Promise((r) => setTimeout(r, 40)); } throw new Error(`GUI condition unmet: ${source}`); };
  const untilWaiting = async () => { for (let i = 0; i < 150 && waiting !== 1; i++) await new Promise((r) => setTimeout(r, 40)); assert.equal(waiting, 1); };
  await until('document.querySelector("#provider").options.length === 2');
  assert.deepEqual(await js('[typeof require, typeof process, typeof window.dragons.request]'), ['undefined', 'undefined', 'function']);
  const preferences = desktop.window.webContents.getLastWebPreferences();
  assert.equal(preferences.sandbox, true); assert.equal(preferences.contextIsolation, true); assert.equal(preferences.nodeIntegration, false);
  await js('document.querySelector("#create").click()');
  await until('!document.querySelector("#send").disabled');
  const sessionId = await js('document.querySelector("#resume-id").value');
  assert.equal(await js('document.querySelector("#session").textContent.includes("configured-gui-model")'), true);
  const send = async (text) => { await js(`document.querySelector('#prompt').value=${JSON.stringify(text)}; document.querySelector('#composer').requestSubmit()`); };
  if (visual) {
    await send('write');
    await until('!document.querySelector("#approval").hidden');
    await assert.rejects(access(join(root, 'approved.txt')));
    console.log('VISUAL_APPROVAL_DENY_READY');
    await until('document.querySelector("#approval").hidden && !document.querySelector("#send").disabled');
    await assert.rejects(access(join(root, 'approved.txt')));
    await send('write');
    await until('!document.querySelector("#approval").hidden');
    console.log('VISUAL_APPROVAL_ALLOW_READY');
    await until('document.querySelector("#approval").hidden && !document.querySelector("#send").disabled');
    assert.equal(await readFile(join(root, 'approved.txt'), 'utf8'), 'approved');
    console.log('DESKTOP_VISUAL_APPROVAL_PASS denied write absent / approved write present / fixture cleaned on exit');
    return;
  }
  await send('stream');
  await until('document.querySelector("#messages").textContent.includes("GUI stream") && !document.querySelector("#send").disabled');
  assert.equal(await js('document.querySelectorAll("#messages img").length'), 0);
  assert.equal(await js('window.executed === undefined'), true);
  assert.equal(await js('document.querySelectorAll("#messages .assistant").length'), 1);
  if (shared) {
    await tui.initialize({ resume: sessionId });
    const running = tui.submit('wait');
    for (let i = 0; i < 100 && !waiting; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(waiting, 1);
    await js('document.querySelector("#refresh").click()');
    await until('document.querySelector("#session").textContent.includes("observing") && document.querySelector("#send").disabled');
    assert.equal(await js('document.querySelector("#cancel").disabled'), true);
    assert.equal(tui.cancel(), true); await running;
    await until('!document.querySelector("#send").disabled');
    await js('document.querySelector("#refresh").click()');
    await until('!document.querySelector("#send").disabled && !document.querySelector("#session").textContent.includes("observing")');
  }
  await send('write'); await until('!document.querySelector("#approval").hidden');
  await assert.rejects(access(join(root, 'approved.txt')));
  await js('document.querySelector("#deny").click()'); await until('!document.querySelector("#send").disabled');
  await assert.rejects(access(join(root, 'approved.txt')));
  await send('write'); await until('!document.querySelector("#approval").hidden');
  await js('document.querySelector("#allow").click()'); await until('!document.querySelector("#send").disabled');
  assert.equal(await readFile(join(root, 'approved.txt'), 'utf8'), 'approved');
  await send('wait'); await until('!document.querySelector("#cancel").disabled'); await untilWaiting();
  await js('document.querySelector("#cancel").click()'); await until('!document.querySelector("#send").disabled');
  await js(`document.querySelector('#resume-id').value=${JSON.stringify(sessionId)}; document.querySelector('#resume').click()`);
  await until('!document.querySelector("#send").disabled');
  await send('resume-check'); await until('document.querySelector("#messages").textContent.includes("RESUME OK") && !document.querySelector("#send").disabled');
  assert.equal(await js('window.dragons.request({type:"shell",command:"no"}).then(r=>r.ok)'), false);
  await send('wait'); await until('!document.querySelector("#cancel").disabled'); await untilWaiting();
  if (shared) { await tui.refresh(); assert.equal(tui.state.busy, true); assert.equal(tui.cancel(), false); }
  desktop.window.webContents.reload();
  for (let i = 0; i < 100 && !desktop.window.isDestroyed(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(desktop.window.isDestroyed(), true);
  await desktop.close();
  assert.equal(cancellations, shared ? 3 : 2);
  if (shared) {
    for (let i = 0; i < 100 && tui.state.busy; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(tui.state.busy, false);
    assert.equal((await runtime.status({ sessionId })).activeRunId, undefined);
    console.log('SHARED_DESKTOP_TUI_SMOKE_PASS real GUI + TUI controller / authenticated SSE / both ownership directions / observer cannot cancel / reload cancels owner only');
  } else await assert.rejects(runtime.status());
  console.log('DESKTOP_GUI_SMOKE_PASS sandbox / IPC / session / stream / inert content / deny / allow / cancel / resume / reload cleanup');
} catch (error) {
  console.error(error); process.exitCode = 1;
} finally {
  clearTimeout(deadline); await desktop?.close(); if (desktop && !desktop.window.isDestroyed()) desktop.window.destroy();
  await tui?.close(); await server?.close(); await sharedHost?.close();
  if (goalServer) await new Promise((resolve, reject) => goalServer.close((error) => error ? reject(error) : resolve()));
  await rm(root, { recursive: true, force: true }); app.exit(process.exitCode || 0);
}
}
void smoke();
