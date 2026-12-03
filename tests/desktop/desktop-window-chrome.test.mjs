import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

// Exercise the real window composition without launching Electron or loading profiles.
async function fixture(platform, workAreaSize = { width: 1440, height: 900 }) {
  const source = await readFile(new URL('../../desktop/main.mjs', import.meta.url), 'utf8');
  const handlers = new Map();
  let options;
  let destroyed = false;
  let disposals = 0;
  let published;
  const dockIcons = [];
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: { url: '' }, setWindowOpenHandler() {},
  });
  const window = Object.assign(new EventEmitter(), {
    webContents: contents,
    async loadURL(url) { contents.mainFrame.url = url; },
    isDestroyed: () => destroyed,
    destroy() { destroyed = true; window.emit('closed'); },
  });
  const isolated = {
    setPermissionRequestHandler() {}, setPermissionCheckHandler() {},
    webRequest: { onBeforeRequest() {} },
  };
  const runtime = { async dispose() { disposals++; } };
  const context = vm.createContext({
    app: { isPackaged: false, dock: { setIcon: (icon) => dockIcons.push(icon) } }, process: { platform, argv: [] },
    URL, console, crypto: { randomUUID: () => 'window-chrome-fixture' },
    fileURLToPath: (url) => new URL(url).pathname,
    screen: { getPrimaryDisplay: () => ({ workAreaSize }) },
    BrowserWindow: function (input) { options = input; return window; },
    session: { fromPartition: () => isolated },
    desktopLocalControls: () => undefined,
    DesktopUpdateController: class {},
    DesktopBridge: class {
      request() { return { ok: true }; }
      close() { return runtime.dispose(); }
    },
    ipcMain: {
      handle: (channel, callback) => handlers.set(channel, callback),
      removeHandler: (channel) => handlers.delete(channel),
    },
  });
  vm.runInContext(source.replace(/^import .*;\r?\n/gm, '')
    .replace('export async function', 'async function')
    .replaceAll('import.meta.url', JSON.stringify('file:///fixture/main.mjs'))
    + '\nglobalThis.open = openDesktop;', context);
  const owner = await context.open(runtime, undefined, (value) => { published = value; });
  assert.equal(owner, published, 'cleanup owner remains published before navigation');
  return { options, dockIcons, isolated, window, contents, handlers, owner, disposals: () => disposals };
}

test('initial window uses a wider workspace without exceeding the display work area', async () => {
  for (const area of [{ width: 2560, height: 1440 }, { width: 1366, height: 768 }, { width: 600, height: 400 }]) {
    const f = await fixture('darwin', area);
    assert.equal(f.options.width, Math.min(1680, area.width));
    assert.equal(f.options.height, Math.min(1000, area.height));
    assert.ok(f.options.minWidth <= f.options.width);
    assert.ok(f.options.minHeight <= f.options.height);
    await f.owner.close();
  }
});

test('the trusted host assigns the app icon to windows and the macOS Dock only', async () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    const f = await fixture(platform);
    assert.equal(f.options.icon, '/fixture/icon.png');
    assert.deepEqual(f.dockIcons, platform === 'darwin' ? ['/fixture/icon.png'] : []);
    await f.owner.close();
  }
});

test('macOS uses a dark content-backed title strip with native traffic lights', async () => {
  const f = await fixture('darwin');
  assert.equal(f.options.backgroundColor, '#111111');
  assert.equal(f.options.titleBarStyle, 'hidden');
  assert.equal(f.options.trafficLightPosition.x, 12);
  assert.equal(f.options.trafficLightPosition.y, 11);
  assert.notEqual(f.options.frame, false, 'do not replace native window controls');
  assert.equal(f.options.titleBarOverlay, undefined);
  for (const option of ['closable', 'minimizable', 'maximizable', 'resizable', 'fullscreenable']) {
    assert.notEqual(f.options[option], false, option);
  }
  const stylesheet = await readFile(new URL('../../desktop/src/style.css', import.meta.url), 'utf8');
  assert.match(stylesheet, /@import\s+"\.\/foundation\.css"/, 'the main window loads the shared palette');
  const foundation = await readFile(new URL('../../desktop/src/foundation.css', import.meta.url), 'utf8');
  assert.match(foundation, /--color-background:\s*#111111;/, 'native backing matches the app background');
  await f.owner.close();
});

for (const platform of ['win32', 'linux']) {
  test(`${platform} retains the OS title bar and native controls`, async () => {
    const f = await fixture(platform);
    assert.equal(f.options.backgroundColor, '#111111');
    for (const option of ['titleBarStyle', 'trafficLightPosition', 'titleBarOverlay']) {
      assert.equal(f.options[option], undefined, option);
    }
    for (const option of ['frame', 'closable', 'minimizable', 'maximizable', 'resizable', 'fullscreenable']) {
      assert.notEqual(f.options[option], false, option);
    }
    await f.owner.close();
  });
}

test('native chrome adds no renderer window-control IPC and preserves sandbox and close ownership', async () => {
  const f = await fixture('darwin');
  const preferences = f.options.webPreferences;
  assert.equal(preferences.session, f.isolated);
  assert.equal(preferences.preload, '/fixture/preload.cjs');
  for (const option of ['sandbox', 'contextIsolation', 'webSecurity']) assert.equal(preferences[option], true, option);
  for (const option of ['nodeIntegration', 'webviewTag', 'navigateOnDragDrop']) assert.equal(preferences[option], false, option);
  assert.deepEqual([...f.handlers.keys()].sort(), ['dragons:events', 'dragons:request']);
  const request = f.handlers.get('dragons:request');
  const valid = { sender: f.contents, senderFrame: f.contents.mainFrame };
  assert.equal((await request(valid, {})).ok, true);
  assert.equal((await request({ ...valid, sender: {} }, {})).ok, false);
  assert.equal((await request({ ...valid, senderFrame: { url: f.contents.mainFrame.url } }, {})).ok, false);
  f.window.emit('closed');
  await f.owner.close();
  await f.owner.close();
  assert.equal(f.window.isDestroyed(), true);
  assert.equal(f.disposals(), 1);
  assert.equal(f.handlers.size, 0);
  assert.equal((await request(valid, {})).ok, false);
});
