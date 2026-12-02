import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";
import { parseTrustedDesktopWorkspaceArg } from "../../dist/desktop/workspace.js";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

type FixtureOptions = {
  messageBox?: (parent: unknown, input: { signal?: AbortSignal; cancelId: number }) => Promise<{ response: number }>;
  home?: boolean;
  ordinary?: boolean;
  defaultWorkspaceFailure?: boolean;
  pickerPending?: boolean;
  pickerFailure?: boolean;
  runtimeFailure?: boolean;
  emitAllClosed?: boolean;
  workArea?: { width: number; height: number };
  hold?: "ready" | "workspace" | "runtime" | "load";
  fail?: "local" | "session" | "window" | "updates" | "bridge" | "ipc" | "load";
  remote?: boolean;
  platform?: string;
  arch?: string;
  visible?: boolean;
  lineEndings?: "crlf";
};

async function fixture(options: FixtureOptions = {}) {
  const source = (await readFile(new URL("../../desktop/main.mjs", import.meta.url), "utf8"))
    .replace(/\r?\n/g, options.lineEndings === "crlf" ? "\r\n" : "\n");
  const handlers = new Map<string, unknown>();
  const order: string[] = [];
  const logs: unknown[][] = [];
  const gate = deferred();
  let computerConsent!: (request: { action: string }, signal: AbortSignal) => Promise<boolean>;
  let creations = 0;
  let windows = 0;
  let disposals = 0;
  let localCloses = 0;
  const selectedPaths: string[] = [];
  const local: { close: () => void; workspacePick?: () => Promise<unknown>; workspacePickFromPath: (path: string) => Promise<unknown> } = {
    close() { localCloses++; order.push("local-close"); },
    async workspacePickFromPath(path: string) { selectedPaths.push(path); if (path !== "/fixture/note.txt") throw new Error("Rejected picker path."); return { path: "note.txt" }; },
  };
  let pickerSelection: { canceled: boolean; filePaths: string[] } = { canceled: true, filePaths: [] };
  let pickerOptions: unknown;
  let pickerCalls = 0;
  const fail = (phase: FixtureOptions["fail"]) => { if (options.fail === phase) throw new Error("private-startup-detail"); };
  let destroyed = false;
  let closes = 0;
  let quits = 0;
  let allowedQuits = 0;
  const signals = new EventEmitter();
  let resolveCleanup!: () => void;
  let rejectCleanup!: (error: Error) => void;
  const cleanup = new Promise<void>((resolve, reject) => { resolveCleanup = resolve; rejectCleanup = reject; });
  const runtime = { dispose() { disposals++; order.push("runtime-dispose"); return cleanup; } };
  async function createRuntime(_path: unknown, optionsForRuntime?: { chromeRead?: unknown }) {
    if (optionsForRuntime?.chromeRead) order.push("chrome-runtime");
    creations++;
    if (options.hold === "runtime") await gate.promise;
    if (options.runtimeFailure) throw new Error("private-runtime-detail");
    return runtime;
  }
  let send!: (event: unknown) => void;
  let switchProfile: ((commit: () => Promise<void>) => Promise<void>) | undefined;
  let loadedURL: string | undefined;
  let windowOptions: { width: number; height: number; minWidth: number; minHeight: number; webPreferences: Record<string, unknown> } | undefined;
  let popup!: () => { action: string };
  let permissionRequest!: (contents: unknown, permission: string, callback: (allowed: boolean) => void) => void;
  let permissionCheck!: () => boolean;
  let beforeRequest!: (details: { url: string }, callback: (result: { cancel: boolean }) => void) => void;
  const requests: unknown[] = [];
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: { url: "" }, setWindowOpenHandler(handler: typeof popup) { popup = handler; },
  });
  const window = Object.assign(new EventEmitter(), {
    show() { order.push("show"); }, focus() { order.push("focus"); }, isVisible: () => options.visible ?? true, isMinimized: () => false,
    webContents: contents, loadURL: async (url: string) => { loadedURL = url; contents.mainFrame.url = url; fail("load"); if (options.hold === "load") await gate.promise; }, isDestroyed: () => destroyed,
    destroy() { destroyed = true; order.push("destroy"); window.emit("closed"); if (options.emitAllClosed) app.emit("window-all-closed"); },
  });
  const app = Object.assign(new EventEmitter(), {
    setName(name: string) { assert.equal(name, "Dragons Agent"); },
    isPackaged: true, getPath: (name: string) => { assert.equal(name, "userData"); return "/fixture/app-data"; },
    whenReady: async () => { if (options.hold === "ready") await gate.promise; },
    quit() { quits++; let prevented = false; app.emit("before-quit", { preventDefault() { prevented = true; order.push("prevent"); } }); if (!prevented) { allowedQuits++; order.push("allowed-exit"); } },
  });
  const context = vm.createContext({
    screen: { getPrimaryDisplay: () => ({ workAreaSize: options.workArea ?? { width: 1920, height: 1080 } }) },
    app, process: { platform: options.platform, arch: options.arch, resourcesPath: "/fixture/resources", argv: options.home || options.ordinary ? ["app"] : ["app", "--workspace=/fixture"], env: { DRAGONS_DESKTOP_LAUNCH_STATUS: "1", ...(options.remote ? { DRAGONS_RUNTIME_URL: "fixture" } : {}) }, cwd: () => "/fixture", on: signals.on.bind(signals) },
    resolve: (...parts: string[]) => parts.join("/"), distribution: {}, Menu: {}, shell: {}, attachChromePairing: () => () => {},
    createMacAppLauncher: (_workspace: string, _run: unknown, picker: (signal: AbortSignal) => Promise<string | undefined>) => picker,
    createChromeReadBroker: () => ({ start: async () => { order.push("chrome-start"); }, close: () => { order.push("chrome-close"); } }),
    writeSync: (_fd: number, message: string) => { order.push(message.trim()); },
    console: { error: (...args: unknown[]) => logs.push(args) },
    URL, crypto: { randomUUID: () => "fixture" }, fileURLToPath: () => "/fixture/preload.cjs", realpath: async (path: string) => path,
    BrowserWindow: function (options: typeof windowOptions) { fail("window"); destroyed = false; window.removeAllListeners(); contents.removeAllListeners(); windowOptions = options; windows++; return window; }, desktopLocalControls: () => { fail("local"); return local; },
    DesktopUpdateController: class { constructor() { fail("updates"); } close() { order.push("updates-close"); } },
    DesktopBridge: class {
      constructor(_runtime: unknown, sink: (event: unknown) => void, _local: unknown, _updates: unknown, switchLocal?: typeof switchProfile) {
        fail("bridge"); send = sink; switchProfile = switchLocal;
      }
      request(input: unknown) { requests.push(input); return { ok: true }; }
      invalidateSnapshotConsent() { order.push("snapshot-invalidate"); }
      close() { closes++; order.push("bridge-close"); local.close(); return runtime.dispose(); }
    },
    session: { fromPartition: () => { fail("session"); return ({
      setPermissionRequestHandler(handler: typeof permissionRequest) { permissionRequest = handler; },
      setPermissionCheckHandler(handler: typeof permissionCheck) { permissionCheck = handler; },
      webRequest: { onBeforeRequest(handler: typeof beforeRequest) { beforeRequest = handler; } },
    }); } },
    ipcMain: { on() {}, removeListener() {}, handle: (key: string, callback: unknown) => { if (key === "dragons:events") fail("ipc"); handlers.set(key, callback); }, removeHandler: (key: string) => {
      assert.equal(destroyed, true, "destroy must precede IPC removal"); order.push(key); handlers.delete(key);
    } },
    createOwnedComputerDriver: () => ({ driver: {}, consent() {}, close() {}, setConsent(callback: typeof computerConsent) { computerConsent = callback; }, windowId: "fixture" }),
    OWNED_APPLICATION: "dragons-agent", dialog: {
      showMessageBox: options.messageBox ?? (async () => ({ response: 0 })),
      showOpenDialog: async (_window: unknown, input: unknown) => {
        pickerCalls++; pickerOptions = input;
        if (options.pickerPending) await gate.promise;
        if (options.pickerFailure) throw new Error("private-picker-detail");
        return pickerSelection;
      },
    },
    isHealthProbeLaunch: () => false,
    parseTrustedDesktopWorkspaceArg,
    createDefaultDesktopWorkspace: async (directory: string) => {
      assert.equal(directory, "/fixture/app-data");
      if (options.defaultWorkspaceFailure) throw new Error("private-workspace-path");
      return options.home ? undefined : "/fixture/app-data/workspace";
    },
    selectDesktopWorkspace: async (input: { selectDirectory: () => Promise<string | undefined> }) => {
      if (options.hold === "workspace") await gate.promise;
      return options.home ? input.selectDirectory() : "/fixture";
    }, createDesktopRuntime: createRuntime, connectRemoteRuntime: createRuntime,
  });
  // Execute the actual launcher and before-quit registration, not an openDesktop-only slice.
  const executable = source.replace(/^import .*;\r?\n/gm, "").replace("export async function", "async function")
    .replaceAll("import.meta.url", JSON.stringify("file:///fixture/main.mjs"))
    .replaceAll("desktop = owner;", "desktop = owner; globalThis.desktop = owner;");
  vm.runInContext(executable, context);
  await flush();
  if (!options.hold && !options.fail && !options.defaultWorkspaceFailure) assert.ok(context.desktop, "real launcher published its owner");
  return { gate, local, selectedPaths, computerConsent, setPickerSelection: (selection: typeof pickerSelection) => { pickerSelection = selection; }, pickerOptions: () => pickerOptions,
    pickerCalls: () => pickerCalls, localCloses: () => localCloses, creations: () => creations, windows: () => windows, disposals: () => disposals, app, contents, window, context, cleanup, rejectCleanup, resolveCleanup, signals, allowedQuits: () => allowedQuits, logs, order, handlers,
    switchProfile: () => switchProfile, loadedURL: () => loadedURL, windowOptions: () => windowOptions, popup: () => popup(),
    permissionRequest: (callback: (allowed: boolean) => void) => permissionRequest(contents, "camera", callback),
    permissionCheck: () => permissionCheck(),
    requestCanceled: (url: string) => { let canceled: boolean | undefined; beforeRequest({ url }, (result) => { canceled = result.cancel; }); return canceled; },
    requests, request: (event: unknown, input: unknown = {}) => (handlers.get("dragons:request") as (event: unknown, input: unknown) => Promise<{ ok: boolean }>)(event, input),
    events: (event: unknown) => (handlers.get("dragons:events") as (event: unknown) => unknown[])(event),
    send: (event: unknown) => send(event), closes: () => closes, quits: () => quits };
}

test("only a local macOS arm64 workspace can present the application picker", async () => {
  for (const remote of [true, false]) {
    const f = await fixture({ platform: "darwin", arch: "arm64", remote });
    const picker = (f.local as { appLauncher?: (signal: AbortSignal) => Promise<string | undefined> }).appLauncher;
    try {
      if (remote) { assert.equal(picker, undefined); continue; }
      assert.ok(picker);
      assert.equal(await picker(new AbortController().signal), undefined);
      f.setPickerSelection({ canceled: false, filePaths: ["/Applications/Fixture.app"] });
      assert.equal(await picker(new AbortController().signal), "/Applications/Fixture.app");
      assert.equal((f.pickerOptions() as { defaultPath: string }).defaultPath, "/Applications");
      assert.equal(await picker(AbortSignal.abort()), undefined);
      assert.equal(f.pickerCalls(), 2);
    } finally { f.app.quit(); f.resolveCleanup(); await flush(); }
  }
});

test("packaged workspaces do not register or start a Chrome page reader", async () => {
  for (const remote of [false, true]) {
    const f = await fixture({ platform: "darwin", arch: "arm64", remote });
    assert.equal(f.order.includes("chrome-runtime"), false);
    assert.equal(f.order.includes("chrome-start"), false);
    f.app.quit(); await flush();
    assert.equal(f.order.includes("chrome-close"), false);
    f.resolveCleanup(); await flush();
  }
});

test("cancelling Computer Use dismisses the owned native consent sheet without another click", async () => {
  const controller = new AbortController();
  let dismissed = 0;
  const f = await fixture({ messageBox: async (parent, input) => {
    assert.equal(parent, f.window);
    assert.equal(input.signal, controller.signal);
    assert.equal(input.cancelId, 0);
    return new Promise((resolve) => input.signal!.addEventListener("abort", () => {
      dismissed++; resolve({ response: input.cancelId });
    }, { once: true }));
  } });
  try {
    const pending = f.computerConsent({ action: "list" }, controller.signal);
    controller.abort();
    assert.equal(await pending, false);
    assert.equal(dismissed, 1);
  } finally { f.app.quit(); f.resolveCleanup(); await flush(); }
});

test("only a local owner reopens; quit drains an in-flight profile commit without replacing the window", async () => {
  const remote = await fixture({ remote: true });
  assert.equal(remote.switchProfile(), undefined);
  remote.app.quit(); remote.resolveCleanup(); await flush();

  const f = await fixture(); const commit = deferred();
  const pending = f.switchProfile()!(() => commit.promise);
  f.app.quit(); f.resolveCleanup(); await flush();
  assert.equal(f.allowedQuits(), 0);
  commit.resolve(); await pending; await flush();
  assert.equal(f.allowedQuits(), 1); assert.equal(f.windows(), 1); assert.equal(f.creations(), 1);
});

test("profile replacement requires successful persistence and draining the previous owner before constructing a new one", async () => {
  const f = await fixture({ platform: "win32", emitAllClosed: true });
  const select = f.switchProfile()!;
  await assert.rejects(select(async () => { throw new Error("selection failed"); }));
  assert.equal(f.windows(), 1); assert.equal(f.disposals(), 0);
  const changing = select(async () => {}); await flush();
  assert.equal(f.windows(), 1); assert.equal(f.disposals(), 1); assert.equal(f.quits(), 0);
  f.app.emit("activate"); f.resolveCleanup(); await changing;
  assert.equal(f.creations(), 2); assert.equal(f.windows(), 2); assert.equal(f.quits(), 0);
  await assert.rejects(select(async () => assert.fail("stale owner cannot commit")), /unavailable/);
  f.app.quit(); await flush();
});

test("native launch status waits for navigation, then shows and focuses before readiness", async () => {
  const f = await fixture({ hold: "load" });
  assert.equal(f.order.includes("DRAGONS_DESKTOP_READY"), false);
  f.gate.resolve(); await flush();
  assert.ok(f.order.indexOf("show") >= 0);
  assert.ok(f.order.indexOf("show") < f.order.indexOf("DRAGONS_DESKTOP_READY"));
  assert.ok(f.order.indexOf("focus") < f.order.indexOf("DRAGONS_DESKTOP_READY"));
  f.app.quit(); f.resolveCleanup(); await flush();
});

test("ordinary packaged launch opens the workspace without a picker", async () => {
  const f = await fixture({ ordinary: true });
  const event = { sender: f.contents, senderFrame: f.contents.mainFrame };
  assert.equal(f.windows(), 1);
  assert.equal(f.pickerCalls(), 0);
  assert.equal(f.creations(), 1);
  assert.equal(JSON.stringify(await f.request(event, { type: "desktop_startup" })), JSON.stringify({ ok: true, value: { mode: "workspace" } }));
  f.app.quit(); f.resolveCleanup(); await flush();
});

test("unavailable default workspace fails closed without a picker or path disclosure", async () => {
  const f = await fixture({ ordinary: true, defaultWorkspaceFailure: true });
  assert.equal(f.windows(), 0);
  assert.equal(f.creations(), 0);
  assert.equal(f.pickerCalls(), 0);
  assert.ok(f.quits() > 0);
  assert.ok(!JSON.stringify(f.logs).includes("private-workspace-path"));
});

test("packaged launch shows home without selecting a folder or creating a runtime", async () => {
  const f = await fixture({ home: true });
  const event = { sender: f.contents, senderFrame: f.contents.mainFrame };
  assert.equal(f.windows(), 1);
  assert.equal(f.pickerCalls(), 0);
  assert.equal(f.creations(), 0);
  assert.ok(f.order.includes("DRAGONS_DESKTOP_READY"));
  assert.equal(JSON.stringify(await f.request(event, { type: "desktop_startup" })), JSON.stringify({ ok: true, value: { mode: "home" } }));
  for (const input of [{ type: "send", content: "never run" }, { type: "settings_read" },
    { type: "session_snapshot", sessionId: null, content: JSON.stringify({ action: "preview", sourceId: "00000000-0000-4000-8000-000000000001", selection: null }) },
    { type: "desktop_open_workspace", path: "/private" }, { type: "desktop_startup", workspace: "/private" }]) {
    assert.equal((await f.request(event, input)).ok, false);
  }
  assert.equal((await f.request({ sender: {}, senderFrame: f.contents.mainFrame }, { type: "desktop_open_workspace" })).ok, false);
  assert.equal((await f.request({ sender: f.contents, senderFrame: { url: f.loadedURL() } }, { type: "desktop_open_workspace" })).ok, false);
  assert.equal(f.pickerCalls(), 0);
  assert.equal(f.requests.length, 0);
  f.app.quit(); await flush();
  assert.equal(f.allowedQuits(), 1);
  assert.equal(f.handlers.size, 0);
  assert.equal(f.disposals(), 0);
});

test("home selection is explicit, cancellation keeps home and selection creates exactly one runtime", async () => {
  const f = await fixture({ home: true });
  const event = { sender: f.contents, senderFrame: f.contents.mainFrame };
  assert.equal((await f.request(event, { type: "desktop_open_workspace" })).ok, true);
  assert.equal(f.pickerCalls(), 1);
  assert.equal(f.creations(), 0);
  assert.equal(f.quits(), 0);
  f.setPickerSelection({ canceled: false, filePaths: ["/fixture"] });
  assert.equal((await f.request(event, { type: "desktop_open_workspace" })).ok, true);
  await flush();
  assert.equal(f.creations(), 1);
  assert.equal(f.windows(), 2);
  assert.equal(f.handlers.size, 2);
  assert.equal((await f.request(event, { type: "desktop_open_workspace" })).ok, false, "active workspaces cannot be switched by this command");
  f.app.quit(); f.resolveCleanup(); await flush();
});

test("pending home picker is single-flight and cannot start a runtime after quit", async () => {
  const f = await fixture({ home: true, pickerPending: true });
  const event = { sender: f.contents, senderFrame: f.contents.mainFrame };
  const pending = f.request(event, { type: "desktop_open_workspace" });
  assert.equal((await f.request(event, { type: "desktop_open_workspace" })).ok, false);
  assert.equal(f.pickerCalls(), 1);
  f.app.quit(); await flush();
  assert.equal(f.allowedQuits(), 1);
  f.setPickerSelection({ canceled: false, filePaths: ["/fixture"] });
  f.gate.resolve();
  assert.equal((await pending).ok, false);
  assert.equal(f.creations(), 0);
  assert.equal(f.handlers.size, 0);
});

test("home picker failures stay sanitized and leave a usable home window", async () => {
  const f = await fixture({ home: true, pickerFailure: true });
  const reply = await f.request({ sender: f.contents, senderFrame: f.contents.mainFrame }, { type: "desktop_open_workspace" });
  assert.equal(reply.ok, false);
  assert.ok(!JSON.stringify(reply).includes("private-picker-detail"));
  assert.equal(f.creations(), 0);
  assert.equal(f.quits(), 0);
  assert.equal(f.handlers.size, 2);
  f.app.quit(); await flush();
});

test("failed home-to-runtime creation returns sanitized retryable home", async () => {
  const f = await fixture({ home: true, runtimeFailure: true });
  f.setPickerSelection({ canceled: false, filePaths: ["/fixture"] });
  const event = { sender: f.contents, senderFrame: f.contents.mainFrame };
  assert.equal((await f.request(event, { type: "desktop_open_workspace" })).ok, false);
  assert.equal(f.creations(), 1);
  assert.equal(f.windows(), 2);
  assert.equal(f.quits(), 0);
  assert.equal(JSON.stringify(await f.request(event, { type: "desktop_startup" })), JSON.stringify({ ok: true, value: { mode: "home", failed: true } }));
  assert.ok(!JSON.stringify(f.logs).includes("private-runtime-detail"));
  f.app.quit(); await flush();
  assert.equal(f.handlers.size, 0);
});

for (const platform of ["win32", "linux"]) test(`home transition does not quit between windows on ${platform}`, async () => {
  const f = await fixture({ home: true, emitAllClosed: true, platform });
  f.setPickerSelection({ canceled: false, filePaths: ["/fixture"] });
  await f.request({ sender: f.contents, senderFrame: f.contents.mainFrame }, { type: "desktop_open_workspace" });
  assert.equal(f.quits(), 0);
  assert.equal(f.windows(), 2);
  assert.equal(f.creations(), 1);
  f.app.quit(); f.resolveCleanup(); await flush();
  assert.equal(f.allowedQuits(), 1);
});

test("late picker from a closed home cannot replace a new macOS home owner", async () => {
  const f = await fixture({ home: true, pickerPending: true, platform: "darwin" });
  const event = { sender: f.contents, senderFrame: f.contents.mainFrame };
  const pending = f.request(event, { type: "desktop_open_workspace" });
  f.window.destroy(); await flush();
  f.app.emit("activate"); await flush();
  assert.equal(f.windows(), 2);
  f.setPickerSelection({ canceled: false, filePaths: ["/fixture"] });
  f.gate.resolve();
  assert.equal((await pending).ok, false);
  assert.equal(f.creations(), 0);
  assert.equal(f.handlers.size, 2);
  f.app.quit(); await flush();
});

test("macOS Dock activation reopens only after old cleanup and coalesces repeated activation", async () => {
  const f = await fixture({ platform: "darwin" });
  f.window.destroy(); f.app.emit("window-all-closed");
  assert.equal(f.quits(), 0, "macOS stays alive without a window");
  f.app.emit("activate"); f.app.emit("activate");
  await flush();
  assert.equal(f.creations(), 1, "old owner must finish disposal first");
  f.resolveCleanup(); await flush(); await flush();
  assert.equal(f.creations(), 2);
  assert.equal(f.windows(), 2);
  assert.equal(f.handlers.size, 2);
  f.app.emit("activate"); await flush();
  assert.equal(f.creations(), 2, "existing window is focused, not replaced");
  f.app.quit(); await flush();
});

test("snapshot consent revocation is owned before pending initial navigation completes", async () => {
  const f = await fixture({ hold: "load" }); const page = f.loadedURL();
  f.contents.emit("did-start-navigation", { url: page, isSameDocument: false, isMainFrame: true });
  assert.equal(f.closes(), 0);
  f.contents.emit("did-start-navigation", { url: `${page}#/settings`, isSameDocument: true, isMainFrame: true });
  assert.equal(f.order.filter(entry => entry === "snapshot-invalidate").length, 2);
  f.contents.emit("did-start-navigation", { url: page, isSameDocument: false, isMainFrame: true });
  assert.equal(f.closes(), 1); assert.equal(f.handlers.size, 0);
  f.gate.resolve(); f.resolveCleanup(); await flush();
  assert.equal(f.order.includes("DRAGONS_DESKTOP_READY"), false);
});

test("preload failure while loading disposes IPC and cannot report a ready window", async () => {
  const f = await fixture({ hold: "load" });
  f.contents.emit("preload-error", {}, "private-preload-path", new Error("private-preload-detail"));
  assert.equal(f.closes(), 1);
  assert.equal(f.handlers.size, 0);
  f.gate.resolve(); await flush();
  assert.equal(f.order.includes("DRAGONS_DESKTOP_READY"), false);
  assert.equal(f.order.includes("DRAGONS_DESKTOP_FAILED"), true);
  f.resolveCleanup(); await flush();
  assert.equal(f.allowedQuits(), 1);
  assert.ok(f.logs.every((args) => !JSON.stringify(args).includes("private-preload")));
});

test("a window that cannot become visible never reports readiness", async () => {
  const f = await fixture({ visible: false });
  assert.equal(f.order.includes("DRAGONS_DESKTOP_READY"), false);
  assert.equal(f.order.includes("DRAGONS_DESKTOP_FAILED"), true);
  f.resolveCleanup(); await flush();
  assert.equal(f.allowedQuits(), 1);
});

for (const quitting of [false, true]) {
  test(`reopening never creates a runtime after ${quitting ? "quit" : "failed previous cleanup"}`, async () => {
    const f = await fixture({ platform: "darwin" });
    f.window.destroy(); f.app.emit("activate"); await flush();
    if (quitting) { f.app.quit(); f.resolveCleanup(); }
    else f.rejectCleanup(new Error("private-reopen-cleanup-detail"));
    await flush(); await flush();
    assert.equal(f.creations(), 1);
    assert.equal(f.allowedQuits(), 1);
    assert.ok(f.logs.every((args) => !JSON.stringify(args).includes("private-reopen-cleanup-detail")));
  });
}

test("activation while initial navigation is pending never publishes readiness or creates a second runtime", async () => {
  const f = await fixture({ platform: "darwin", hold: "load" });
  f.app.emit("activate"); f.app.emit("activate"); await flush();
  assert.equal(f.creations(), 1);
  assert.equal(f.order.includes("DRAGONS_DESKTOP_READY"), false);
  f.app.quit(); f.resolveCleanup(); f.gate.resolve(); await flush();
  assert.equal(f.order.includes("DRAGONS_DESKTOP_READY"), false);
});

test("main window opens larger without exceeding the display work area", async () => {
  for (const workArea of [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }, { width: 600, height: 450 }]) {
    const f = await fixture({ workArea });
    const bounds = f.windowOptions()!;
    assert.equal(bounds.width, Math.min(1680, workArea.width));
    assert.equal(bounds.height, Math.min(1000, workArea.height));
    assert.equal(bounds.minWidth, Math.min(640, workArea.width));
    assert.equal(bounds.minHeight, Math.min(480, workArea.height));
    f.app.quit(); f.resolveCleanup(); await flush();
  }
});

test("bundled UI loads only three exact local assets without relaxing Electron isolation", async () => {
  const f = await fixture();
  assert.equal(f.loadedURL(), "file:///fixture/ui/index.html");
  for (const name of ["index.html", "renderer.js", "style.css"]) {
    const url = `file:///fixture/ui/${name}`;
    assert.equal(f.requestCanceled(url), false, url);
    for (const suffix of ["?v=1", "?", "#route", "/extra"]) assert.equal(f.requestCanceled(url + suffix), true, url + suffix);
  }
  for (const url of [
    "file:///fixture/index.html", "file:///fixture/renderer.js", "file:///fixture/style.css",
    "file:///fixture/ui/chunk.js", "file:///fixture/ui/renderer.js.map", "file:///fixture/secret.html",
    "file:///fixture/preload.cjs", "file:///private/other.html", "http://localhost:5173/",
    "http://127.0.0.1:5173/", "https://example.invalid/", "ws://localhost:5173/",
    "data:text/html,fixture", "about:blank",
  ]) assert.equal(f.requestCanceled(url), true, url);
  const preferences = f.windowOptions()!.webPreferences;
  for (const key of ["sandbox", "contextIsolation", "webSecurity"]) assert.equal(preferences[key], true, key);
  for (const key of ["nodeIntegration", "webviewTag", "navigateOnDragDrop"]) assert.equal(preferences[key], false, key);
  assert.equal(preferences.preload, "/fixture/preload.cjs");
  assert.equal(f.popup().action, "deny");
  assert.equal(f.permissionCheck(), false);
  f.permissionRequest((allowed) => assert.equal(allowed, false));
  for (const event of ["will-navigate", "will-attach-webview"]) {
    let prevented = false;
    f.contents.emit(event, { preventDefault() { prevented = true; } });
    assert.equal(prevented, true, event);
  }
  f.resolveCleanup();
  await f.context.desktop.close();
});

test("main-frame fragment routing preserves runtime ownership and both IPC channels", async () => {
  const f = await fixture();
  const page = "file:///fixture/ui/index.html";
  const event = { sender: f.contents, senderFrame: f.contents.mainFrame };
  for (const fragment of ["#/chat", "#/files?path=note.txt", "#/settings", "", "#"]) {
    const url = page + fragment;
    f.contents.emit("did-start-navigation", { url, isSameDocument: true, isMainFrame: true });
    f.contents.mainFrame.url = url;
    assert.equal(f.closes(), 0, url);
    assert.equal(f.disposals(), 0, url);
    assert.equal(f.window.isDestroyed(), false);
    assert.equal((await f.request(event, { fragment })).ok, true);
    f.send({ type: "fixture", fragment });
    assert.equal(f.events(event).length, 1);
    assert.equal(f.handlers.size, 2);
  }
  assert.equal(f.requests.length, 5);
  assert.equal(f.order.filter(entry => entry === "snapshot-invalidate").length, 5, "routing revokes consent without transferring runtime ownership");
  // A real reload still disconnects even if it targets the same routed URL.
  f.contents.emit("did-start-navigation", { url: page + "#/chat", isSameDocument: false, isMainFrame: true });
  assert.equal(f.closes(), 1);
  assert.equal(f.handlers.size, 0);
  f.resolveCleanup();
  await f.context.desktop.close();
});

test("IPC admits only the owned main frame at the exact UI document, ignoring only fragments", async () => {
  const f = await fixture();
  const page = "file:///fixture/ui/index.html";
  const event = { sender: f.contents, senderFrame: f.contents.mainFrame };
  f.send({ type: "retained" });
  for (const url of [page + "?", page + "?v=1#/chat", page + "/#/chat", page + "%23/chat",
    "file:///fixture/index.html#/chat", "file:///fixture/ui/other.html#/chat",
    "file:///fixture/ui/../ui/index.html#/chat", "https://example.invalid/#/chat", "about:blank", ""]) {
    f.contents.mainFrame.url = url;
    assert.equal((await f.request(event)).ok, false, url);
    assert.equal(f.events(event).length, 0, url);
  }
  f.contents.mainFrame.url = page + "#/chat";
  for (const untrusted of [
    { sender: {}, senderFrame: f.contents.mainFrame },
    { sender: f.contents, senderFrame: { url: page + "#/chat" } },
    { sender: f.contents, senderFrame: undefined },
  ]) {
    assert.equal((await f.request(untrusted)).ok, false);
    assert.equal(f.events(untrusted).length, 0);
  }
  assert.equal(f.requests.length, 0);
  assert.equal(f.events(event).length, 1, "untrusted polls cannot drain events");
  f.resolveCleanup();
  await f.context.desktop.close();
});

for (const [url, inPlace, mainFrame] of [
  ["file:///fixture/ui/index.html?query=1#/chat", true, true],
  ["file:///fixture/other.html#/chat", true, true],
  ["https://example.invalid/#/chat", true, true],
  ["file:///fixture/ui/index.html#/chat", true, false],
  ["file:///fixture/ui/index.html#/chat", false, true],
] as const) {
  test(`non-routing navigation disconnects (${url}, inPlace=${inPlace}, mainFrame=${mainFrame})`, async () => {
    const f = await fixture();
    f.contents.emit("did-start-navigation", { url, isSameDocument: inPlace, isMainFrame: mainFrame });
    assert.equal(f.closes(), 1);
    assert.equal(f.disposals(), 1);
    assert.equal(f.handlers.size, 0);
    f.resolveCleanup();
    await f.context.desktop.close();
  });
}

test("native file picker stays in the owned window and passes selection through the workspace validator", async () => {
  const f = await fixture();
  assert.deepEqual(await f.local.workspacePick?.(), undefined);
  assert.deepEqual(f.selectedPaths, []);
  f.setPickerSelection({ canceled: false, filePaths: ["/fixture/note.txt"] });
  assert.equal(JSON.stringify(await f.local.workspacePick?.()), '{"path":"note.txt"}');
  assert.equal(JSON.stringify(f.pickerOptions()), '{"title":"Choose a workspace file","defaultPath":"/fixture","properties":["openFile"]}');
  assert.deepEqual(f.selectedPaths, ["/fixture/note.txt"]);
  f.setPickerSelection({ canceled: false, filePaths: ["/private/outside.txt"] });
  await assert.rejects(f.local.workspacePick!(), /Rejected picker path/);
  assert.deepEqual(f.selectedPaths, ["/fixture/note.txt", "/private/outside.txt"]);
  f.resolveCleanup();
  await f.context.desktop.close();
  await assert.rejects(f.local.workspacePick!(), /Desktop unavailable/);
});

test("main lifecycle fixture also runs when checkout uses CRLF", async () => {
  const f = await fixture({ lineEndings: "crlf" });
  f.app.quit();
  assert.equal(f.closes(), 1);
  f.resolveCleanup();
  await flush();
  assert.equal(f.allowedQuits(), 1);
});

for (const lifecycle of ["preload-error", "render-process-gone", "unresponsive", "closed", "did-start-navigation"]) {
  test(`main owns rejected ${lifecycle} cleanup without changing the external close contract`, async () => {
    const f = await fixture();
    (lifecycle === "closed" ? f.window : f.contents).emit(lifecycle);
    const closing = f.context.desktop.close();
    assert.equal(closing, f.cleanup);
    assert.equal(f.context.desktop.close(), closing);
    f.rejectCleanup(new Error("private-cleanup-detail"));
    await flush();
    await assert.rejects(closing, /private-cleanup-detail/);
    assert.equal(f.closes(), 1, "destroy's synchronous closed event must reuse cleanup");
    assert.equal(f.handlers.size, 0);
    assert.ok(f.order.indexOf("destroy") < f.order.indexOf("dragons:request"));
    assert.ok(f.logs.length > 0);
    assert.ok(f.logs.every((args) => args.length === 1 && args[0] === "Desktop cleanup failed."));
  });
}

test("overflow owns rejected bridge cleanup without leaking private errors", async () => {
  const f = await fixture();
  for (let i = 0; i < 257; i++) f.send({ type: "fixture" });
  assert.equal(f.closes(), 1);
  f.rejectCleanup(new Error("private-overflow-detail"));
  await flush();
  assert.deepEqual(f.logs, [["Desktop cleanup failed."]]);
});

test("real before-quit chain quits once after rejection and owns its terminal rejection", async () => {
  const f = await fixture();
  let prevented = 0;
  const event = { preventDefault() { prevented++; } };
  f.app.emit("before-quit", event);
  f.app.emit("before-quit", event);
  assert.equal(prevented, 2);
  assert.equal(f.quits(), 0, "quit waits for cleanup settlement");
  assert.equal(f.closes(), 1);
  f.rejectCleanup(new Error("private-quit-detail"));
  await flush(); await flush();
  assert.equal(f.quits(), 1, "app.quit reentrancy must not start another shutdown");
  assert.equal(f.handlers.size, 0);
  assert.ok(f.logs.length > 0);
  assert.ok(f.logs.every((args) => args.length === 1 && args[0] === "Desktop cleanup failed."));
  // node:test reports any unhandled rejection from the real lifecycle/quit chains as failure.
});

for (const rejected of [false, true]) {
  test(`all repeated quit events and signals wait for cleanup (${rejected ? "reject" : "resolve"})`, async () => {
    const f = await fixture();
    f.app.quit();
    f.app.emit("window-all-closed");
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGINT"]) f.signals.emit(signal);
    assert.equal(f.allowedQuits(), 0, "no quit event may bypass pending disposal");
    assert.equal(f.closes(), 1);
    assert.equal(f.handlers.size, 0);
    if (rejected) f.rejectCleanup(new Error("private-cleanup-detail")); else f.resolveCleanup();
    await flush(); await flush();
    assert.equal(f.allowedQuits(), 1, "one final quit is allowed only after cleanup settles");
    assert.equal(f.closes(), 1);
    assert.ok(f.logs.every((args) => args.length === 1 && args[0] === "Desktop cleanup failed."));
  });
}

for (const rejected of [false, true]) {
  test(`quit during pending loadURL disposes before exit without waiting for navigation (${rejected ? "reject" : "resolve"})`, async () => {
    const f = await fixture({ hold: "load" });
    assert.equal(f.handlers.size, 2, "renderer IPC is already live while loadURL is pending");
    f.app.quit();
    f.app.quit();
    assert.equal(f.closes(), 1);
    assert.equal(f.disposals(), 1);
    assert.equal(f.handlers.size, 0);
    assert.equal(f.allowedQuits(), 0);
    f.order.push("cleanup-settled");
    if (rejected) f.rejectCleanup(new Error("private-cleanup-detail")); else f.resolveCleanup();
    await flush();
    assert.equal(f.allowedQuits(), 1, "a never-settling loadURL must not hang shutdown");
    for (const step of ["bridge-close", "runtime-dispose", "dragons:request", "dragons:events", "cleanup-settled"]) {
      assert.ok(f.order.indexOf(step) < f.order.indexOf("allowed-exit"), step);
    }
    f.gate.reject(new Error("navigation aborted by quit"));
    await flush();
    assert.equal(f.allowedQuits(), 1);
    assert.equal(f.disposals(), 1);
    assert.ok(f.logs.every((args) => args.length === 1 && args[0] === "Desktop cleanup failed."));
  });
}

for (const hold of ["ready", "workspace"] as const) {
  test(`quit before ${hold} completes neither hangs nor starts a late runtime`, async () => {
    const f = await fixture({ hold });
    f.app.quit();
    await flush();
    assert.equal(f.allowedQuits(), 1);
    assert.equal(f.creations(), 0);
    f.gate.resolve();
    await flush();
    assert.equal(f.creations(), 0);
    assert.equal(f.windows(), 0);
    assert.equal(f.handlers.size, 0);
  });
}

for (const remote of [false, true]) {
  for (const rejected of [false, true]) {
    test(`quit during ${remote ? "remote" : "local"} runtime creation owns ${rejected ? "rejection" : "late runtime"}`, async () => {
      const f = await fixture({ hold: "runtime", remote });
      assert.equal(f.creations(), 1);
      f.app.quit();
      await flush();
      assert.equal(f.allowedQuits(), 0);
      if (rejected) f.gate.reject(new Error("private-runtime-detail")); else f.gate.resolve();
      await flush();
      if (!rejected) {
        assert.equal(f.disposals(), 1);
        assert.equal(f.allowedQuits(), 0);
        f.resolveCleanup();
        await flush();
      }
      assert.equal(f.allowedQuits(), 1);
      assert.equal(f.windows(), 0);
      assert.equal(f.handlers.size, 0);
    });
  }
}

for (const fail of ["local", "session", "window", "updates", "bridge", "ipc", "load"] as const) {
  for (const rejected of [false, true]) {
    test(`partial startup failure at ${fail} releases owned runtime and IPC before exit (${rejected ? "reject" : "resolve"})`, async () => {
      const f = await fixture({ fail });
      assert.equal(f.disposals(), 1);
      assert.equal(f.allowedQuits(), 0);
      assert.equal(f.handlers.size, 0);
      if (rejected) f.rejectCleanup(new Error("private-cleanup-detail")); else f.resolveCleanup();
      await flush();
      assert.equal(f.allowedQuits(), 1);
      assert.equal(f.disposals(), 1);
      assert.equal(f.localCloses(), fail === "local" ? 0 : 1);
      assert.ok(f.order.indexOf("runtime-dispose") < f.order.indexOf("allowed-exit"));
      assert.ok(f.logs.every((args) => !JSON.stringify(args).includes("private-startup-detail")));
    });
  }
}
