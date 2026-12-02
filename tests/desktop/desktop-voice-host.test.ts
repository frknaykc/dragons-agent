import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import vm from "node:vm";
import test from "node:test";
import { DesktopBridge, type DesktopLocalControls } from "../../dist/desktop/bridge.js";
import { createDesktopVoiceConsent, createDesktopVoiceService, type DesktopVoiceOptions } from "../../dist/desktop/voice-service.js";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";
import { saveDragonsConfig } from "../../dist/config.js";

for (const configured of [false, true]) {
  test(`trusted host composes and disposes voice (configured=${configured}) in an isolated profile`, async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-voice-host-")));
    const configPath = join(root, "settings", "config.json");
    const profileName = `voice-${randomUUID()}`;
    const profiles = createDragonsProfileStore({ configPath });
    let bridge: DesktopBridge | undefined;
    try {
      const profile = await profiles.create(profileName);
      await saveDragonsConfig({ provider: "local", model: "fixture" }, profile.configPath);
      let capture = 0;
      const runtime = await createDesktopRuntime(root, { configPath, profileName, ...(configured ? { voice: {
        enabled: true, platform: "darwin" as const, requestConsent: () => true,
        microphone: { async captureOnce() { capture++; return { mimeType: "audio/wav" as const, bytes: new Uint8Array([1]) }; } },
        provider: { async transcribe() { return "host draft"; }, async synthesize() { assert.fail(); } },
      } } : {}) });
      const local = desktopLocalControls(runtime)!;
      assert.ok(local.voice); assert.equal(local.voice.status().available, configured);
      bridge = new DesktopBridge(runtime, () => assert.fail("Dictation never runs the agent"), local);
      const created = await bridge.request({ type: "create" }); assert.ok(created.ok);
      if (created.ok && configured) {
        const sessionId = (created.value as { id: string }).id;
        assert.deepEqual(await bridge.request({ type: "voice_start", sessionId }), { ok: true, value: { sessionId, transcript: "host draft" } });
      }
      assert.equal(capture, configured ? 1 : 0);
      await bridge.close(); assert.equal(local.voice.status().state, "closed");
    } finally { await bridge?.close(); await rm(root, { recursive: true, force: true }); }
  });
}

test("partial host startup clears the already-started cron timer when voice construction throws", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-partial-host-")));
  const configPath = join(root, "settings", "config.json");
  const profileName = `voice-${randomUUID()}`;
  const profiles = createDragonsProfileStore({ configPath });
  const timers = new Set<ReturnType<typeof setInterval>>();
  const cleared = new Set<ReturnType<typeof setInterval>>();
  const startInterval = globalThis.setInterval;
  const stopInterval = globalThis.clearInterval;
  t.mock.method(globalThis, "setInterval", (callback: () => void, delay: number) => {
    const timer = startInterval(callback, delay); timers.add(timer); return timer;
  });
  t.mock.method(globalThis, "clearInterval", (timer: ReturnType<typeof setInterval>) => {
    cleared.add(timer); stopInterval(timer);
  });
  try {
    const profile = await profiles.create(profileName);
    await saveDragonsConfig({ provider: "local", model: "fixture" }, profile.configPath);
    await assert.rejects(createDesktopRuntime(root, { configPath, profileName, voice: { timeoutMs: 0 } }), { code: "invalid_input" });
    assert.ok(timers.size > 0, "the regression must reach cron startup before voice validation");
    assert.deepEqual(cleared, timers, "every started timer must be disposed before startup rejects");
  } finally {
    for (const timer of timers) stopInterval(timer);
    t.mock.restoreAll();
    await rm(root, { recursive: true, force: true });
  }
});

test("host close remains idempotent and closes other services after a synchronous voice close failure", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-close-failure-")));
  const configPath = join(root, "settings", "config.json");
  const profileName = `voice-${randomUUID()}`;
  const profiles = createDragonsProfileStore({ configPath });
  let runtime: Awaited<ReturnType<typeof createDesktopRuntime>> | undefined;
  let local: DesktopLocalControls | undefined;
  try {
    const profile = await profiles.create(profileName);
    await saveDragonsConfig({ provider: "local", model: "fixture" }, profile.configPath);
    runtime = await createDesktopRuntime(root, { configPath, profileName });
    local = desktopLocalControls(runtime)!;
    let closes = 0;
    const voice = local.voice!;
    local.voice = { ...voice, close() { closes++; throw new Error("fixture close failure"); } };
    const closing = local.close!();
    assert.equal(local.close!(), closing, "repeated close must return the same settlement");
    await assert.rejects(closing, /fixture close failure/);
    assert.equal(closes, 1);
    await assert.rejects(local.cron!({ action: "status" }), /closed/i);
    await assert.rejects(local.bots!.list(), /closed/i);
    await assert.rejects(local.sessionManagement!.list(), /closed/i);
    await voice.close();
  } finally {
    await local?.close?.().catch(() => undefined);
    await runtime?.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

for (const allow of [false, true]) {
  test(`actual Electron composition requires native confirmation plus OS microphone permission (allow=${allow})`, async () => {
    const source = await readFile(new URL("../../desktop/main.mjs", import.meta.url), "utf8");
    const calls: string[] = [];
    let destroyed = false;
    let permission = "not-determined";
    const local = { voice: createDesktopVoiceService(), async close() { await this.voice.close(); } };
    const contents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, mainFrame: { url: "" } });
    const window = Object.assign(new EventEmitter(), { webContents: contents, isDestroyed: () => destroyed,
      async loadURL(url: string) { contents.mainFrame.url = url; }, destroy() { destroyed = true; window.emit("closed"); } });
    const handlers = new Map<string, (event: unknown, input: unknown) => Promise<unknown>>();
    const sessionId = "00000000-0000-0000-0000-000000000001";
    const runtime = { async createSession() { return { id: sessionId }; }, async status() { return {}; }, async dispose() {} };
    const context = vm.createContext({
      URL, crypto: { randomUUID }, process: { argv: [], platform: "darwin" }, app: { isPackaged: false },
      fileURLToPath: () => "/fixture/preload.cjs", console,
      desktopLocalControls: () => local, DesktopBridge, createDesktopVoiceConsent,
      createDesktopVoiceService: (options: DesktopVoiceOptions) => {
        assert.deepEqual(Object.keys(options).sort(), ["apiKey", "enabled", "executable", "requestConsent"]);
        return createDesktopVoiceService({ ...options, platform: "darwin", microphone: { async captureOnce() { calls.push("capture"); return { mimeType: "audio/wav", bytes: new Uint8Array([1]) }; } },
          provider: { async transcribe() { calls.push("transcribe"); return "safe draft"; }, async synthesize() { assert.fail(); } } });
      },
      DesktopUpdateController: class { async close() {} },
      screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1440, height: 900 } }) },
      BrowserWindow: function () { return window; },
      session: { fromPartition: () => ({ setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, webRequest: { onBeforeRequest() {} } }) },
      ipcMain: { handle: (key: string, handler: (event: unknown, input: unknown) => Promise<unknown>) => handlers.set(key, handler), removeHandler: (key: string) => handlers.delete(key) },
      dialog: { async showMessageBox(_window: unknown, options: { message: string; defaultId: number; cancelId: number }) {
        assert.match(options.message, /10 seconds.*OpenAI/); assert.equal(options.defaultId, 0); assert.equal(options.cancelId, 0);
        calls.push("confirm"); return { response: allow ? 1 : 0 };
      } },
      systemPreferences: { getMediaAccessStatus(kind: string) { assert.equal(kind, "microphone"); return permission; },
        async askForMediaAccess(kind: string) { assert.equal(kind, "microphone"); calls.push("os"); permission = "granted"; return true; } },
    });
    vm.runInContext(source.replace(/^import .*;\r?\n/gm, "").replace("export async function", "async function")
      .replaceAll("import.meta.url", JSON.stringify("file:///fixture/main.mjs")), context);
    const owner = await context.openDesktop(runtime, undefined, undefined, undefined, undefined, { enabled: true, apiKey: "fixture-only", executable: "/fixture/ffmpeg" }) as { close(): Promise<void> };
    try {
      assert.deepEqual(calls, []);
      const sender = { sender: contents, senderFrame: contents.mainFrame };
      const request = (input: unknown) => handlers.get("dragons:request")!(sender, input);
      await request({ type: "create" });
      const result = await request({ type: "voice_start", sessionId }) as { ok: boolean };
      assert.equal(result.ok, allow);
      assert.deepEqual(calls, allow ? ["confirm", "os", "capture", "transcribe"] : ["confirm"]);
      assert.equal(JSON.stringify(await request({ type: "voice_status" })).includes("fixture-only"), false);
      assert.deepEqual(await handlers.get("dragons:request")!({ sender: {}, senderFrame: contents.mainFrame }, { type: "voice_start", sessionId }),
        vm.runInContext('({ ok: false, error: { code: "CLOSED", message: "Client unavailable." } })', context));
    } finally { await owner.close(); }
    assert.equal(local.voice.status().state, "closed");
  });
}
