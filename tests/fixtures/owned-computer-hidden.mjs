// Trusted fixture main only. No page/DevTools automation ports, screen access or native input.
import assert from 'node:assert/strict';
import { app, BrowserWindow, ipcMain, session } from 'electron';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

const root = process.env.DRAGONS_COMPUTER_FIXTURE;
const archive = process.env.DRAGONS_COMPUTER_ARCHIVE;
assert.ok(root && isAbsolute(root) && root === process.env.HOME && root === process.cwd());
assert.ok(archive && isAbsolute(archive) && archive.endsWith('/Contents/Resources/app.asar'));
app.setPath('userData', join(root, 'electron')); app.setPath('logs', join(root, 'logs'));
app.setActivationPolicy('prohibited');
const asset = name => pathToFileURL(join(archive, name)).href;
const page = asset('desktop/ui/index.html');
let stage = 'startup';
let win, owned;
const pass = label => console.log(`COMPUTER_PASS ${label}`);
async function main() {
  const { createOwnedComputerDriver, OWNED_APPLICATION } = await import(asset('dist/desktop/owned-computer-driver.js'));
  const { createComputerUseTools } = await import(asset('dist/computer-use.js'));
  const isolated = session.fromPartition('owned-hidden');
  const assets = ['index.html', 'renderer.js', 'style.css'].map(name => asset('desktop/ui/' + name));
  isolated.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !assets.includes(url) }));
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_wc, _perm, answer) => answer(false));
  win = new BrowserWindow({ show: false, focusable: false, width: 1440, height: 900, title: 'Dragons Agent',
    titleBarStyle: 'hidden', trafficLightPosition: { x: 12, y: 11 }, webPreferences: { session: isolated,
      preload: join(archive, 'desktop/preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, navigateOnDragDrop: false, offscreen: true, backgroundThrottling: false } });
  const wc = win.webContents;
  // Trap even attempts that the driver/tool catches and converts to normal failures.
  // Do not forward to Electron: a regression must fail without acquiring any pixels.
  let capturePageCalls = 0;
  const forbidPixels = () => { capturePageCalls++; throw new Error('Unexpected capturePage call.'); };
  for (const surface of [win, wc]) Object.defineProperty(surface, 'capturePage', { value: forbidPixels });
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', e => e.preventDefault());
  function trusted(e) { return e.sender === wc && e.senderFrame === wc.mainFrame && e.senderFrame.url.split('#')[0] === page; }
  let boardReads = 0;
  ipcMain.handle('dragons:events', e => trusted(e) ? [] : Promise.reject(new Error('untrusted')));
  ipcMain.handle('dragons:request', (event, req) => {
    if (trusted(event)) {
      if (req?.type === 'desktop_startup') return { ok: true, value: { mode: 'workspace' } };
      if (req?.type === 'kanban_board') { boardReads++; return { ok: true, value: [] }; }
      if (req?.type === 'providers') return { ok: true, value: [] };
    }
    return { ok: false, error: { code: 'INVALID_MESSAGE', message: 'Fixture service unavailable.' } };
  });
  owned = createOwnedComputerDriver(page, { window: () => win, onReply(callback) {
    ipcMain.on('dragons:computer:reply', callback); return () => ipcMain.off('dragons:computer:reply', callback);
  } });
  ipcMain.on('dragons:computer:authorize', (event, request) => { event.returnValue = owned.authorize(event, request); });
  let decision = async () => true;
  const consents = [];
  owned.setConsent(async req => { consents.push(req.action); return decision(req); });
  const tools = createComputerUseTools({ allowedApplications: [OWNED_APPLICATION], driver: owned.driver, consent: owned.consent });
  const invoke = (name, input, signal) => tools.find(t => t.name === 'computer_' + name).execute(input, { signal });
  const js = expr => wc.executeJavaScript(expr);
  async function until(expr) {
    for (let i = 0; i < 80; i++) { if (await js(expr)) return; await wait(40); }
    throw new Error('unmet');
  }
  stage = 'board-navigation';
  await win.loadURL(page);
  await until("typeof document.querySelector('#kanban-refresh')?.onclick === 'function'");
  await js("window.dispatchEvent(new CustomEvent('dragons:navigate-pane', { detail:'board', cancelable:true }))");
  await until("document.querySelector('#kanban-refresh').checkVisibility() && !document.querySelector('#kanban-refresh').disabled");
  await wait(150);
  assert.equal(win.isVisible(), false); assert.equal(win.isFocused(), false);
  stage = 'list';
  const list = await invoke('list_windows', {});
  assert.ok(list.ok); assert.deepEqual(JSON.parse(list.output).map(w => w.id), [owned.windowId]);
  const windowId = owned.windowId;
  const capture = async () => {
    const result = await invoke('capture_window', { windowId });
    assert.equal(capturePageCalls, 0);
    if (!result.ok) {
      // Only a bounded plain-text refusal, never a serialized snapshot or image payload.
      assert.match(result.output, /^[A-Za-z][A-Za-z ;,.-]{1,127}$/);
      assert.doesNotMatch(result.output, /image|base64|png/i);
    }
    return result;
  };
  const target = async () => {
    const result = await capture(); assert.ok(result.ok);
    const snapshot = JSON.parse(result.output);
    assert.deepEqual(Object.keys(snapshot).sort(), ['elements', 'revision', 'windowId']);
    const { elements, revision } = snapshot;
    assert.equal(snapshot.windowId, windowId); assert.match(revision, /^owned-\d+$/);
    assert.equal(elements.length, 1);
    const { x, y, width, height, ...button } = elements[0];
    assert.deepEqual(button, { id: 'kanban-refresh', role: 'AXButton', label: 'Refresh board', editable: false });
    assert.ok([x, y, width, height].every(Number.isSafeInteger) && x >= 0 && y >= 0 && width > 0 && height > 0);
    return { windowId, revision, elementId: button.id };
  };
  stage = 'owned-capture';
  const baseline = await target(); pass('owned_button_and_revision_only');
  stage = 'discovery';
  const initialReads = boardReads;
  // Actual packaged runAgent and tool; only the model/decisions are fixtures. A refusal
  // at runtime must not even reach the independent consent surface or touch the board.
  const { runAgent } = await import(asset('dist/agent.js'));
  const task = 'Refresh board düğmesine bir kez tıkla';
  const { TOOL_SEARCH_THRESHOLD } = await import(asset('dist/tool-catalog.js'));
  const fixtures = Array.from({ length: TOOL_SEARCH_THRESHOLD }, (_, index) => ({ name: `fixture_${index}`, operation: 'READ',
    description: 'Unrelated fixture.', inputSchema: { type: 'object', properties: {} }, execute: () => assert.fail('unrelated tool') }));
  const call = (name, input) => ({ responseId: name, text: '', toolCalls: [{ name, callId: name, arguments: JSON.stringify(input) }] });
  const options = { task, programmaticTools: false,
    tools: [...tools, ...fixtures], model: { async respond(request) {
      if (!request.previousResponseId) return call('tool_search', { query: task });
      if (request.previousResponseId === 'tool_search') {
        const { results } = JSON.parse(request.toolOutputs[0].output);
        const click = results.find(t => t.name === 'computer_click_element');
        assert.equal(click?.operation, 'EXECUTE', 'The board command must discover the click tool.');
        return call('tool_describe', { names: [click.name] });
      }
      if (request.previousResponseId === 'tool_describe') return call('computer_click_element', baseline);
      return { responseId: 'done', text: 'done', toolCalls: [] };
    } } };
  let approvals = 0;
  await runAgent({ ...options, authorize: req => {
    if (req.operation === 'READ') return true;
    assert.equal(req.name, 'computer_click_element'); approvals++; return false;
  } });
  assert.equal(approvals, 1); assert.equal(boardReads, initialReads);
  assert.deepEqual(consents, ['list', 'capture']); pass('board_command_discovery'); pass('runtime_deny_no_consent_or_effect');
  // The real renderer shows and dismisses the runtime approval UI between inspection
  // and dispatch. A change to that UI alone must not stale an unchanged board.
  stage = 'allow-once';
  await runAgent({ ...options, authorize: async req => {
    if (req.operation === 'READ') return true;
    assert.equal(req.name, 'computer_click_element');
    approvals++;
    await js("document.querySelector('#approval').hidden = false");
    await js("document.querySelector('#approval').hidden = true");
    return true;
  } });
  assert.equal(approvals, 2);
  await until("document.querySelector('#kanban-status').textContent === '0 tasks · refreshed'");
  assert.equal(boardReads, initialReads + 1);
  assert.deepEqual(consents, ['list', 'capture', 'click']); pass('allow_once_refresh_effect');
  stage = 'deny';
  const next = await target();
  decision = async () => false;
  assert.equal((await invoke('click_element', next)).ok, false);
  assert.equal((await capture()).ok, false);
  assert.deepEqual(consents.slice(-2), ['click', 'capture']); assert.equal(boardReads, initialReads + 1); pass('fresh_denial');
  stage = 'stale-after-consent';
  decision = async req => {
    if (req.action === 'click') await js("document.querySelector('#kanban-status').textContent = 'Fixture revision change'");
    return true;
  };
  assert.equal((await invoke('click_element', next)).ok, false);
  assert.equal(consents.at(-1), 'click'); assert.equal(boardReads, initialReads + 1); pass('stale_revision_after_consent');
  stage = 'moved-after-consent';
  const pinned = await target();
  decision = async req => {
    if (req.action === 'click') await js("document.styleSheets[0].insertRule('#kanban-refresh { transform: translateX(-4px) !important; }', 0)");
    return true;
  };
  assert.equal((await invoke('click_element', pinned)).ok, false);
  assert.equal(boardReads, initialReads + 1);
  await js("document.styleSheets[0].deleteRule(0)"); pass('moved_target_refused');
  stage = 'cancel';
  const current = await target(); const abort = new AbortController();
  let late; let entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  decision = async () => { entered(); return new Promise(resolve => { late = resolve; }); };
  const clicking = invoke('click_element', current, abort.signal);
  await waiting; abort.abort(); assert.equal((await clicking).ok, false); late(true); await wait(100);
  assert.equal(boardReads, initialReads + 1); pass('cancel_ignores_late_consent');
  stage = 'approval-overlay'; decision = async () => true;
  await js("document.querySelector('#approval').hidden = false");
  assert.equal((await capture()).ok, false);
  await js("document.querySelector('#approval').hidden = true"); pass('approval_blocks_snapshot');
  stage = 'fixed-overlay';
  // Cover the former masthead clip without obscuring the button. Check the overlay by DOM hit test only.
  await js("const tile = document.createElement('div'); tile.id='fixture-tile'; tile.style.cssText='position:fixed;left:4px;top:4px;width:30px;height:20px;background:magenta;z-index:2147483647'; document.body.append(tile)");
  const overlayPresent = () => js("document.elementFromPoint(10, 10)?.id === 'fixture-tile'");
  assert.ok(await overlayPresent()); await target(); assert.ok(await overlayPresent()); pass('stable_overlay_metadata_only');
  assert.equal(capturePageCalls, 0); pass('zero_capture_page_calls');
  assert.equal(win.isVisible(), false); assert.equal(win.isFocused(), false);
  pass('completed'); return 0;
}
void app.whenReady().then(main).catch(() => { console.log(`COMPUTER_FAIL ${stage}`); return 1; }).then(code => {
  owned?.close(); if (win && !win.isDestroyed()) win.destroy(); app.exit(code);
});
