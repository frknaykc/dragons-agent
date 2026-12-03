import assert from "node:assert/strict";
import test from "node:test";
import { DesktopBridge, type DesktopBridgeReply, type DesktopLocalControls } from "../../dist/desktop/bridge.js";
import { createDesktopVoiceConsent, createDesktopVoiceService } from "../../dist/desktop/voice-service.js";
import type { DragonsRuntime, RuntimeSession, RuntimeStatus } from "../../dist/runtime.js";

const id = "00000000-0000-0000-0000-000000000001";
const other = "00000000-0000-0000-0000-000000000002";
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }
function error(reply: DesktopBridgeReply, code: string) { assert.equal(reply.ok, false); if (!reply.ok) assert.equal(reply.error.code, code); }
function fixture() {
  const transcription = deferred<string>();
  const entered = deferred<void>();
  let consents = 0;
  let sends = 0;
  const session: RuntimeSession = { id, createdAt: "now", updatedAt: "now", workingDirectory: "/fixture", provider: "local", model: "fake", messageCount: 0, hasContinuation: false, planTaskCount: 0 };
  const status: RuntimeStatus = { session, contextCharacters: 0, contextBudgetChars: 1000, recentDiagnostics: [] };
  const runtime = {
    async createSession() { return session; }, async resumeSession() { return { ...session, id: other }; },
    async status() { return { ...status, session: { ...session } }; }, async dispose() {},
    async sendUserInput() { sends++; throw new Error("unexpected send"); },
  } as unknown as DragonsRuntime;
  const voice = createDesktopVoiceService({ enabled: true, platform: "darwin", requestConsent: () => { consents++; return true; },
    microphone: { async captureOnce() { return { mimeType: "audio/wav", bytes: new Uint8Array([1]) }; } },
    provider: { transcribe() { entered.resolve(); return transcription.promise; }, async synthesize() { throw new Error(); } } });
  const bridge = new DesktopBridge(runtime, () => {}, { voice, close: () => voice.close() } as unknown as DesktopLocalControls);
  return { bridge, voice, runtime, session, status, entered, transcription, consents: () => consents, sends: () => sends };
}

test("voice IPC admits only exact bounded gesture messages, never configuration or credentials", async () => {
  const f = fixture();
  for (const type of ["voice_status", "voice_cancel"]) {
    assert.equal((await f.bridge.request({ type })).ok, true);
    error(await f.bridge.request({ type, sessionId: id }), "INVALID_MESSAGE");
  }
  for (const extra of [{ apiKey: "not-a-key" }, { executable: "/malicious" }, { consent: true }, { provider: "fake" }]) {
    error(await f.bridge.request({ type: "voice_start", sessionId: id, ...extra }), "INVALID_MESSAGE");
  }
  error(await f.bridge.request({ type: "voice_start" }), "INVALID_MESSAGE");
  assert.equal(f.consents(), 0); await f.bridge.close();
});

test("unconfigured bridge reports safe unavailable status", async () => {
  const bridge = new DesktopBridge({ async dispose() {} } as unknown as DragonsRuntime, () => {});
  const reply = await bridge.request({ type: "voice_status" });
  assert.equal(reply.ok, true);
  if (reply.ok) assert.deepEqual(reply.value, { available: false, state: "idle", reason: "disabled", recordingMs: 10000, stopBehavior: "cancel-and-discard" });
  await bridge.close();
});

test("dictation reserves admission against sends, session changes and slash actions; status/cancel stay usable", async () => {
  const f = fixture();
  error(await f.bridge.request({ type: "voice_start", sessionId: id }), "NO_SESSION");
  await f.bridge.request({ type: "create" });
  error(await f.bridge.request({ type: "voice_start", sessionId: other }), "STALE_SESSION");
  const pending = f.bridge.request({ type: "voice_start", sessionId: id });
  await f.entered.promise;
  for (const request of [{ type: "voice_start", sessionId: id }, { type: "send", sessionId: id, content: "No" },
    { type: "resume", sessionId: other }, { type: "create" }, { type: "slash", content: "/new" }]) error(await f.bridge.request(request), "BUSY");
  const snapshot = await f.bridge.request({ type: "voice_status" });
  assert.ok(snapshot.ok && (snapshot.value as { state: string }).state === "transcribing");
  await f.bridge.request({ type: "voice_cancel" });
  error(await pending, "RUNTIME_ERROR");
  f.transcription.resolve("late private draft");
  assert.equal(f.sends(), 0);
  assert.equal(f.consents(), 1);
  await f.bridge.close();
});

test("successful draft carries its session, never enters runtime, and status holds no transcript", async () => {
  const f = fixture(); await f.bridge.request({ type: "create" });
  const pending = f.bridge.request({ type: "voice_start", sessionId: id }); await f.entered.promise;
  f.transcription.resolve("/new <literal> @file");
  assert.deepEqual(await pending, { ok: true, value: { sessionId: id, transcript: "/new <literal> @file" } });
  assert.equal(JSON.stringify(await f.bridge.request({ type: "voice_status" })).includes("literal"), false);
  assert.equal(f.sends(), 0); await f.bridge.close();
});

test("cancel during asynchronous admission cannot start late consent", async () => {
  const f = fixture(); await f.bridge.request({ type: "create" });
  const gate = deferred<RuntimeStatus>(); f.runtime.status = () => gate.promise;
  const pending = f.bridge.request({ type: "voice_start", sessionId: id });
  await f.bridge.request({ type: "voice_cancel" }); gate.resolve(f.status);
  error(await pending, "STALE_SESSION"); assert.equal(f.consents(), 0); await f.bridge.close();
});

for (const change of ["external-active", "external-completed", "close"] as const) {
  test(`late draft is discarded after ${change}`, async () => {
    const f = fixture(); await f.bridge.request({ type: "create" });
    const pending = f.bridge.request({ type: "voice_start", sessionId: id }); await f.entered.promise;
    if (change === "external-active") f.status.activeRunId = "external";
    if (change === "external-completed") f.session.messageCount++;
    if (change === "close") await f.bridge.close();
    f.transcription.resolve("must be discarded");
    error(await pending, change === "close" ? "CLOSED" : "STALE_SESSION"); await f.bridge.close();
  });
}

for (const permission of ["denied", "restricted", "unknown", "not-determined", "granted"]) {
  test(`native gate requires fresh confirmation and verified OS permission (${permission})`, async () => {
    const calls: string[] = []; let state = permission;
    const consent = createDesktopVoiceConsent({ available: () => true,
      async confirm() { calls.push("confirm"); return true; }, permissionStatus: () => state,
      async requestPermission() { calls.push("os"); state = "granted"; return true; } });
    const result = await consent(new AbortController().signal);
    assert.equal(result, permission === "granted" || permission === "not-determined");
    assert.deepEqual(calls, permission === "not-determined" ? ["confirm", "os"] : ["confirm"]);
    if (result) { await consent(new AbortController().signal); assert.equal(calls.filter((v) => v === "confirm").length, 2); }
  });
}

test("cancelled native confirmation cannot open a late OS permission prompt", async () => {
  const controller = new AbortController(); const dialog = deferred<boolean>(); let os = 0;
  const consent = createDesktopVoiceConsent({ available: () => true, confirm: () => dialog.promise,
    permissionStatus: () => "not-determined", async requestPermission() { os++; return true; } });
  const pending = consent(controller.signal); controller.abort(); dialog.resolve(true);
  assert.equal(await pending, false); assert.equal(os, 0);
});
