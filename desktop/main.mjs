import { app, BrowserWindow, dialog, ipcMain, Menu, screen, session, shell, systemPreferences } from 'electron';
import { attachChromePairing } from './chrome-pairing.mjs';
import distribution from '../package.json' with { type: 'json' };

import { fileURLToPath, pathToFileURL } from 'node:url';
import { realpath } from 'node:fs/promises';
import { writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { DesktopBridge } from '../dist/desktop/bridge.js';
import { createMacAppLauncher } from '../dist/desktop/app-launch.js';
import { createDesktopRuntime, desktopLocalControls } from '../dist/desktop/host.js';
import { createDesktopVoiceConsent, createDesktopVoiceService } from '../dist/desktop/voice-service.js';
import { connectRemoteRuntime } from '../dist/remote/runtime.js';
import { createDefaultDesktopWorkspace, parseTrustedDesktopWorkspaceArg, selectDesktopWorkspace } from '../dist/desktop/workspace.js';
import { createDesktopSecretPrompt } from './secret-prompt.mjs';
import { DesktopUpdateController } from '../dist/desktop/update-controller.js';
import { isHealthProbeLaunch } from '../dist/desktop/update-health.js';
import { createOwnedComputerDriver, OWNED_APPLICATION } from '../dist/desktop/owned-computer-driver.js';

const asset = (name) => new URL(name, import.meta.url);
const page = asset('ui/index.html').href;

/** One sandboxed local view; home owns no runtime. No renderer-chosen workspace. */
// Optional trusted launcher composition only; no workspace/environment discovery.
// trustedVoice: explicit host-only { enabled, apiKey, executable }; no credential or binary discovery.
export async function openDesktop(runtime, trustedUpdates, publish = () => {}, ownedComputer, trustedWorkspace, trustedVoice, lifecycle) {
  // HashRouter may change only the fragment; queries and other documents remain untrusted.
  const sameDocument = (url) => typeof url === 'string' && url.split('#', 1)[0] === page;
  let window;
  let bridge;
  let local;
  let updates;
  let cleanup;
  let events = [];
  let bytes = 0;
  let closed = false;
  let pickingWorkspace = false;
  let profileCommit;
  let closePairing;
  let chromeSession;
  const channels = [];
  const authorizeOwned = (event, input) => { event.returnValue = !!ownedComputer?.authorize(event, input); };
  function close() {
    if (cleanup) return cleanup;
    closed = true; events = []; bytes = 0;
    chromeSession?.close();
    closePairing?.();

    ownedComputer?.close();
    // Publish cleanup before destroy() synchronously reenters through 'closed'.
    try {
      cleanup = bridge ? bridge.close() : Promise.resolve().then(async () => {
        try { await local?.close(); } catch { /* Continue disposing partial startup. */ }
        try { await runtime?.dispose(); } finally { await updates?.close(); }
      });
      // Dock activation and quit must also drain a selection already writing active.json.
      if (profileCommit) cleanup = Promise.all([cleanup, profileCommit]);

    } catch (error) { cleanup = Promise.reject(error); }
    if (window && !window.isDestroyed()) window.destroy();
    for (const channel of channels) {
      if (channel === 'dragons:computer:authorize') ipcMain.removeListener(channel, authorizeOwned);
      else ipcMain.removeHandler(channel);
    }
    channels.length = 0;
    return cleanup;
  }
  const owner = { get window() { return window; }, close };
  publish(owner);
  try {
    local = runtime ? desktopLocalControls(runtime) : undefined;
    if (local && trustedWorkspace) {
      if (ownedComputer && process.platform === 'darwin' && process.arch === 'arm64') {
        let pickingApp = false;
        local.appLauncher = createMacAppLauncher(trustedWorkspace, undefined, async (signal) => {
          if (closed || signal.aborted || pickingApp || !window || window.isDestroyed()) return;
          pickingApp = true;
          try {
            const selection = await dialog.showOpenDialog(window, { title: 'Choose an application to open', buttonLabel: 'Open application',
              defaultPath: '/Applications', properties: ['openFile'], filters: [{ name: 'Applications', extensions: ['app'] }] });
            if (!closed && !signal.aborted && !window.isDestroyed() && !selection.canceled && selection.filePaths.length === 1) return selection.filePaths[0];
          } finally { pickingApp = false; }
        });
      }
      local.workspacePick = async () => {
        if (closed || !window || window.isDestroyed()) throw new Error('Desktop unavailable.');
        const selection = await dialog.showOpenDialog(window, {
          title: 'Choose a workspace file', defaultPath: trustedWorkspace, properties: ['openFile'],
        });
        if (closed || !window || window.isDestroyed()) throw new Error('Desktop unavailable.');
        if (selection.canceled || !selection.filePaths[0]) return undefined;
        // Never disclose an absolute picker path to the renderer, including rejected selections.
        return local.workspacePickFromPath(selection.filePaths[0]);
      };
    }
    const isolated = session.fromPartition(`dragons-${crypto.randomUUID()}`);
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    const assets = new Set(['ui/index.html', 'ui/renderer.js', 'ui/style.css'].map((name) => asset(name).href));
    isolated.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !assets.has(details.url) }));
    const workArea = screen.getPrimaryDisplay().workAreaSize;
    const icon = fileURLToPath(asset('icon.png'));
    // Development launches use Electron's bundle; override its Dock icon too.
    if (globalThis.process?.platform === 'darwin') app.dock?.setIcon(icon);
    window = new BrowserWindow({
      icon,
      width: Math.min(1680, workArea.width), height: Math.min(1000, workArea.height),
      minWidth: Math.min(640, workArea.width), minHeight: Math.min(480, workArea.height), title: 'Dragons Agent',
      // Match --color-background before the renderer paints. macOS keeps native
      // traffic lights above WindowTitlebar's 44px draggable content strip.
      backgroundColor: '#111111',
      ...(globalThis.process?.platform === 'darwin' ? {
        titleBarStyle: 'hidden', trafficLightPosition: { x: 12, y: 11 },
      } : {}),
      // Other platforms retain their native frame and window controls.
      webPreferences: {
        session: isolated, preload: fileURLToPath(asset('preload.cjs')),
        sandbox: true, contextIsolation: true, nodeIntegration: false,
        webSecurity: true, webviewTag: false, navigateOnDragDrop: false,
      },
    });
    if (local && ownedComputer && app.isPackaged && process.platform === 'darwin' && process.arch === 'arm64') {
      if (distribution.dragonsNativeTabs === true && process.env.DRAGONS_TAB_CONTROL_LAUNCH === '1') {
        const { nativeTabHost } = await import('./mac-tab-control.mjs');
        if (closed || window.isDestroyed()) return owner;
        local.macTabs = nativeTabHost(window, dialog);
      }
      if (distribution.dragonsChromeSession === true) {
        const { createChromeSessionMenu } = await import('./chrome-session-menu.mjs');
        if (closed || window.isDestroyed()) return owner;
        chromeSession = createChromeSessionMenu({ window, local, dialog });
      }
      closePairing = attachChromePairing({ window, dialog, Menu, shell, directory: resolve(process.resourcesPath, 'chrome-pair'), sessionItems: chromeSession?.items });
    }
    if (ownedComputer) {
      ipcMain.on('dragons:computer:authorize', authorizeOwned);
      channels.push('dragons:computer:authorize');
      ownedComputer.setConsent(async (request, signal) => {
        if (closed || signal.aborted || !window || window.isDestroyed() ||
          (request.applicationId !== undefined && request.applicationId !== OWNED_APPLICATION) ||
          (request.windowId !== undefined && request.windowId !== ownedComputer.windowId) ||
          (request.action !== 'list' && request.action !== 'capture' && request.action !== 'click') ||
          (request.action === 'click' && request.elementLabel !== 'Refresh board')) return false;
        const detail = request.action === 'click' ? 'Click “Refresh board” (read-only board refresh).' :
          request.action === 'capture' ? 'Inspect the Refresh board button and its revision. No screenshot is taken.' :
          'List this Dragons Agent window only.';
        const result = await dialog.showMessageBox(window, {
          type: 'question', title: 'Computer Use · Dragons Agent only', signal,
          message: 'Allow this single Computer Use action?', detail,
          buttons: ['Deny', 'Allow once'], defaultId: 0, cancelId: 0, noLink: true,
        });
        return !closed && !signal.aborted && !window.isDestroyed() && result.response === 1;
      });
    }
    if (local && trustedVoice) {
      await local.voice?.close();
      local.voice = createDesktopVoiceService({
        enabled: trustedVoice.enabled === true, apiKey: trustedVoice.apiKey, executable: trustedVoice.executable,
        requestConsent: createDesktopVoiceConsent({
          available: () => process.platform === 'darwin' && !closed && !window.isDestroyed(),
          confirm: async () => (await dialog.showMessageBox(window, {
            type: 'question', title: 'Dictate a draft',
            message: 'Record 10 seconds of microphone audio and send it to OpenAI for transcription?',
            detail: 'Audio is not saved by Dragons. The transcript is an editable draft only, never sent to the agent automatically. Cancel discards the recording and transcript.',
            buttons: ['Cancel', 'Record and transcribe'], defaultId: 0, cancelId: 0, noLink: true,
          })).response === 1,
          permissionStatus: () => systemPreferences.getMediaAccessStatus('microphone'),
          requestPermission: () => systemPreferences.askForMediaAccess('microphone'),
        }),
      });
      if (closed) { await local.voice.close(); return owner; }
    }
    if (local?.loginApiKey) local.requestSecret = createDesktopSecretPrompt({ BrowserWindow, ipcMain, session, parent: window });
    if (runtime) updates = trustedUpdates instanceof DesktopUpdateController ? trustedUpdates : new DesktopUpdateController(trustedUpdates);
    if (runtime) bridge = new DesktopBridge(runtime, (event) => {
      if (closed) return;
      const size = JSON.stringify(event).length;
      if (events.length >= 256 || bytes + size > 524288) {
        events = [{ type: 'client_disconnected', message: 'Event capacity exceeded. Reopen the window to resume.' }];
        bytes = 0;
        closed = true;
        chromeSession?.close();
        closePairing?.();

        ownedComputer?.close();
        void bridge.close().catch(() => console.error('Desktop cleanup failed.'));
        return;
      }
      events.push(event); bytes += size;
    }, local, updates, local && lifecycle?.reopenProfile ? async (commit) => {
      if (closed) throw new Error('Desktop unavailable.');
      chromeSession?.close();
      profileCommit = commit();
      try { await profileCommit; } finally { profileCommit = undefined; }
      if (!closed) await lifecycle.reopenProfile(owner);
    } : undefined);
    function trusted(event) {
      return event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && sameDocument(event.senderFrame?.url);
    }
    // This foundation deliberately supports one window. IPC exposes no Electron objects.
    ipcMain.handle('dragons:request', async (event, input) => {
      if (!trusted(event) || closed) return { ok: false, error: { code: 'CLOSED', message: 'Client unavailable.' } };
      if (input?.type === 'desktop_startup' || input?.type === 'desktop_open_workspace') {
        if (Array.isArray(input) || Object.keys(input).length !== 1) return { ok: false, error: { code: 'INVALID_MESSAGE', message: 'Invalid desktop command.' } };
        if (input.type === 'desktop_startup') return { ok: true, value: { mode: runtime ? 'workspace' : 'home', ...(lifecycle?.failed ? { failed: true } : {}) } };
        if (runtime || !lifecycle?.openWorkspace) return { ok: false, error: { code: 'INVALID_MESSAGE', message: 'Project selection is only available from home.' } };
        if (pickingWorkspace) return { ok: false, error: { code: 'BUSY', message: 'Project selection is already open.' } };
        pickingWorkspace = true;
        try {
          const directory = await selectDesktopWorkspace({
            packaged: true, workingDirectory: '',
            selectDirectory: async () => {
              const selection = await dialog.showOpenDialog(window, { title: 'Open a Dragons project', properties: ['openDirectory'] });
              return selection.canceled ? undefined : selection.filePaths[0];
            },
          });
          if (closed || window.isDestroyed()) return { ok: false, error: { code: 'CLOSED', message: 'Client unavailable.' } };
          if (directory === undefined) return { ok: true, value: { opened: false } };
          // Only the host's validated native picker result reaches runtime creation.
          if (!await lifecycle.openWorkspace(directory)) throw new Error('Project unavailable.');
          return { ok: true, value: { opened: true } };
        } catch {
          return { ok: false, error: { code: 'RUNTIME_ERROR', message: 'Unable to open the project. Choose an accessible folder and try again.' } };
        } finally { pickingWorkspace = false; }
      }
      return bridge ? bridge.request(input) : { ok: false, error: { code: 'NO_SESSION', message: 'Open a project before using workspace tools.' } };
    });
    channels.push('dragons:request');
    ipcMain.handle('dragons:events', (event) => {
      if (!trusted(event)) return [];
      const batch = events; events = []; bytes = 0; return batch;
    });
    channels.push('dragons:events');
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => { bridge?.invalidateSnapshotConsent(); event.preventDefault(); });
    window.webContents.on('will-attach-webview', (event) => event.preventDefault());
    window.webContents.on('preload-error', () => { void close().catch(() => console.error('Desktop cleanup failed.')); });
    window.webContents.on('render-process-gone', () => { void close().catch(() => console.error('Desktop cleanup failed.')); });
    window.webContents.on('unresponsive', () => { void close().catch(() => console.error('Desktop cleanup failed.')); });
    window.on('closed', () => { void close().catch(() => console.error('Desktop cleanup failed.')); });
    // Install revocation before navigation can yield. Only the initial exact
    // owned-page load is admitted; reload is never a new consent owner.
    let initialNavigation = true;
    window.webContents.on('did-start-navigation', (details) => {
      bridge?.invalidateSnapshotConsent();
      if (initialNavigation && details?.isMainFrame === true && details.isSameDocument === false && details.url === page) {
        initialNavigation = false;
        return;
      }
      if (details?.isSameDocument === true && details.isMainFrame === true && sameDocument(details.url)) return;
      void close().catch(() => console.error('Desktop cleanup failed.'));
    });
    await window.loadURL(page);
    initialNavigation = false;
    if (closed) return owner;
    return owner;
  } catch { await close(); throw new Error('Desktop launch failed.'); }
}

if (app.isPackaged || (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)) {
  app.setName('Dragons Agent');
  let desktop;
  let ownedComputer;
  let pendingRuntime;
  let exiting = false;
  let cleanupComplete = false;
  let opening;
  let workingDirectory;
  let workspaceSelected = false;
  let switchingWorkspace = false;
  let recoverHome = false;
  let homeFailed = false;
  const reportLaunch = (status) => {
    if (process.env.DRAGONS_DESKTOP_LAUNCH_STATUS !== '1') return;
    try { writeSync(3, `DRAGONS_DESKTOP_${status}\n`); } catch { /* Launcher may already have exited. */ }
  };
  app.on('before-quit', (event) => {
    if (cleanupComplete) return;
    event.preventDefault();
    if (exiting) return;
    exiting = true;
    // Readiness/workspace prompts own no runtime and must not delay quit. Once
    // creation starts, retain its result for disposal even if it resolves late.
    // Never await loadURL here: destroying its window may leave it unsettled.
    void (desktop ? desktop.close() : pendingRuntime?.then(() => desktop?.close()) ?? Promise.resolve()).finally(() => {
      cleanupComplete = true;
      app.quit();
    }).catch(() => console.error('Desktop cleanup failed.'));
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !switchingWorkspace) app.quit(); });
  // macOS keeps the app alive after closing a window. A new owner must wait for
  // the previous runtime's disposal; repeated Dock clicks share one opening.
  app.on('activate', () => {
    if (exiting || opening) return;
    if (desktop?.window && !desktop.window.isDestroyed()) {
      if (desktop.window.isMinimized()) desktop.window.restore();
      desktop.window.show(); desktop.window.focus();
      return;
    }
    start();
  });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => app.quit());
  function start() {
    if (exiting || opening) return;
    opening = open().finally(() => { opening = undefined; });
    return opening;
  }
  async function open() { try {
    await app.whenReady();
    if (exiting) return;
    // This deliberately stops before workspace selection, config loading or runtime creation.
    if (isHealthProbeLaunch(process.argv)) {
      console.log('DRAGONS_UPDATE_HEALTH_OK');
      app.quit();
      return;
    }
    if (desktop) {
      await desktop.close();
      if (exiting) return;
      desktop = undefined; pendingRuntime = undefined;
    }
    // Explicit launchers retain their workspace. Ordinary packaged launches use
    // an isolated application-owned folder, not Electron's arbitrary launch cwd.
    if (!workspaceSelected && !process.env.DRAGONS_RUNTIME_URL) {
      const trustedWorkspace = app.isPackaged ? parseTrustedDesktopWorkspaceArg(process.argv.slice(1)) : undefined;
      if (app.isPackaged && trustedWorkspace === undefined) {
        workingDirectory = await createDefaultDesktopWorkspace(app.getPath('userData'));
        workspaceSelected = workingDirectory !== undefined;
      } else {
        workingDirectory = await selectDesktopWorkspace({
          packaged: app.isPackaged, workingDirectory: process.cwd(), trustedWorkspace,
          selectDirectory: async () => undefined,
        });
        workspaceSelected = workingDirectory !== undefined;
      }
    }
    if (exiting) return;
    if (!process.env.DRAGONS_RUNTIME_URL && !workspaceSelected) {
      await openDesktop(undefined, undefined, (owner) => { desktop = owner; }, undefined, undefined, undefined, {
        failed: homeFailed,
        async openWorkspace(directory) {
          if (exiting || opening) throw new Error('Desktop unavailable.');
          workingDirectory = directory; workspaceSelected = true;
          switchingWorkspace = true; recoverHome = true;
          try { await start(); } finally { switchingWorkspace = false; }
          return workspaceSelected && !exiting;
        },
      });
      if (exiting) return;
      showReady();
      return;
    }
    workspaceSelected = true;

    pendingRuntime = (process.env.DRAGONS_RUNTIME_URL
      ? connectRemoteRuntime({ url: process.env.DRAGONS_RUNTIME_URL, token: process.env.DRAGONS_REMOTE_TOKEN || '' })
      : (() => {
        ownedComputer = createOwnedComputerDriver(page, {
          window: () => desktop?.window,
          onReply(handler) {
            const listener = (event, reply) => handler(event, reply);
            ipcMain.on('dragons:computer:reply', listener);
            return () => ipcMain.removeListener('dragons:computer:reply', listener);
          },
        });
        return createDesktopRuntime(workingDirectory, { openChatGPTVerification: () => {
          if (exiting) return false;
          void shell.openExternal('https://auth.openai.com/codex/device').catch(() => {});
          return true;
        }, computerUse: {
          driver: ownedComputer.driver, consent: ownedComputer.consent,
          allowedApplications: [OWNED_APPLICATION],
        } });
      })()).then((runtime) => {
        let cleanup;
        desktop = { close: () => cleanup ??= Promise.resolve().then(async () => {
          ownedComputer?.close();
          try { await desktopLocalControls(runtime)?.close(); } finally { await runtime.dispose(); }
        }) };
        return runtime;
      });
    const runtime = await pendingRuntime;
    if (exiting) return;
    const trustedWorkspace = workingDirectory ? await realpath(workingDirectory) : undefined;
    if (exiting) return;
    await openDesktop(runtime, undefined, (owner) => { desktop = owner; }, ownedComputer, trustedWorkspace, undefined,
      process.env.DRAGONS_RUNTIME_URL ? undefined : {

        // No profile name/path or renderer lifecycle event enters runtime composition.
        // start() re-reads the host's committed selection in the same workspace.
        async reopenProfile(owner) {
          if (opening) await opening;
          if (exiting || opening || desktop !== owner || owner.window.isDestroyed()) return;
          switchingWorkspace = true;
          try { await start(); } finally { switchingWorkspace = false; }
        },
      });
    if (exiting) return;
    showReady();
    recoverHome = false; homeFailed = false;
  } catch {
    ownedComputer?.close();
    if (exiting) return;
    if (recoverHome) {
      recoverHome = false;
      try {
        await desktop?.close();
        if (exiting) return;
        desktop = undefined; pendingRuntime = undefined; ownedComputer = undefined;
        workingDirectory = undefined; workspaceSelected = false; homeFailed = true;
        await open();
        return;
      } catch { /* Failed cleanup must never create another owner. */ }
    }
    reportLaunch('FAILED');
    process.exitCode = 1;
    console.error('Unable to open Dragons Desktop. Check local configuration and workspace.');
    app.quit();
  } }
  function showReady() {
    if (!desktop?.window || desktop.window.isDestroyed()) throw new Error('Desktop window unavailable.');
    desktop.window.show(); desktop.window.focus();
    if (!desktop.window.isVisible()) throw new Error('Desktop window unavailable.');
    reportLaunch('READY');
  }
  start();
}
