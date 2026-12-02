import assert from "node:assert/strict";
import test from "node:test";
import { createDesktopVoiceService, type DesktopVoiceOptions } from "../../dist/desktop/voice-service.js";
import { MAX_TRANSCRIPT_CHARS, VoiceError, type VoiceAudio, type VoiceMicrophone, type VoiceProvider } from "../../dist/voice.js";

const audio: VoiceAudio = { mimeType: "audio/wav", bytes: Uint8Array.from([1, 2, 3]) };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function fixture(overrides: Partial<DesktopVoiceOptions> = {}) {
  const calls: string[] = [];
  const provider: VoiceProvider = {
    async transcribe() { calls.push("transcribe"); return "A draft, not an agent request."; },
    async synthesize() { assert.fail("Dictation must never synthesize speech"); },
  };
  const microphone: VoiceMicrophone = {
    async captureOnce({ signal, maxBytes, maxDurationMs }) {
      assert.equal(signal.aborted, false);
      assert.ok(maxBytes <= 10 * 1024 * 1024);
      assert.ok(maxDurationMs <= 30_000);
      calls.push("capture");
      return audio;
    },
  };
  const service = createDesktopVoiceService({ enabled: true, platform: "darwin", provider, microphone,
    requestConsent: () => { calls.push("consent"); return true; }, ...overrides });
  return { service, calls };
}
const code = (expected: string) => (error: unknown) => error instanceof VoiceError && error.code === expected;

test("Desktop dictation is inert at construction/status and returns an ephemeral literal draft", async () => {
  const { service, calls } = fixture();
  assert.equal(service.status().state, "idle");
  assert.equal(service.status().available, true);
  assert.deepEqual(calls, []);
  assert.deepEqual(await service.start(), { transcript: "A draft, not an agent request." });
  assert.deepEqual(calls, ["consent", "capture", "transcribe"]);
  assert.equal(service.status().state, "idle");
  assert.equal("transcript" in service.status(), false);
  await service.start();
  assert.equal(calls.filter((call) => call === "consent").length, 2);
  await service.close();
});

for (const [name, options, reason] of [
  ["disabled", { enabled: false }, "disabled"],
  ["no provider", { provider: undefined }, "not_configured"],
  ["no microphone", { microphone: undefined }, "not_configured"],
  ["no permission host", { requestConsent: undefined }, "permission_unavailable"],
  ["unsupported OS", { platform: "linux" }, "unsupported_platform"],
] as const) {
  test(`Desktop dictation fails closed: ${name}`, async () => {
    const { service, calls } = fixture(options);
    assert.equal(service.status().available, false);
    assert.equal(service.status().reason, reason);
    await assert.rejects(service.start(), code("permission_denied"));
    assert.deepEqual(calls, []);
    await service.close();
  });
}

test("denied consent never opens a device or sends audio", async () => {
  const { service, calls } = fixture({ requestConsent: () => false });
  await assert.rejects(service.start(), code("permission_denied"));
  assert.deepEqual(calls, []);
  assert.equal(service.status().errorCode, "permission_denied");
  await service.close();
});

test("concurrent start is refused before asynchronous consent and cancel discards late consent", async () => {
  const consent = deferred<boolean>();
  const entered = deferred<void>();
  let signal!: AbortSignal;
  const { service, calls } = fixture({ requestConsent: (active) => {
    signal = active; entered.resolve(); return consent.promise;
  } });
  const pending = service.start();
  await assert.rejects(service.start(), code("invalid_input"));
  await entered.promise;
  assert.equal(service.status().state, "consent");
  service.cancel();
  assert.equal(signal.aborted, true);
  await assert.rejects(pending, code("cancelled"));
  consent.resolve(true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
  assert.equal(service.status().state, "idle");
  await service.close();
});

test("stop is explicitly cancel-and-discard, not unsupported partial transcription", async () => {
  const capture = deferred<VoiceAudio>();
  const entered = deferred<void>();
  let signal!: AbortSignal;
  const { service, calls } = fixture({ microphone: { captureOnce(options) {
    signal = options.signal; entered.resolve(); return capture.promise;
  } } });
  const pending = service.start();
  await entered.promise;
  assert.equal(service.status().state, "capturing");
  assert.equal(service.status().stopBehavior, "cancel-and-discard");
  service.stop();
  await assert.rejects(pending, code("cancelled"));
  assert.equal(signal.aborted, true);
  capture.resolve(audio);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["consent"]);
  await service.close();
});

test("close/disconnect aborts transcription, rejects late results and permanently closes admission", async () => {
  const transcription = deferred<string>();
  const entered = deferred<void>();
  let signal!: AbortSignal;
  const { service } = fixture({ provider: {
    transcribe(_audio, active) { signal = active!; entered.resolve(); return transcription.promise; },
    async synthesize() { assert.fail(); },
  } });
  const pending = service.start();
  const rejected = assert.rejects(pending, code("cancelled"));
  await entered.promise;
  assert.equal(service.status().state, "transcribing");
  await service.close();
  await rejected;
  assert.equal(signal.aborted, true);
  transcription.resolve("Must not reach a composer");
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(service.status().state, "closed");
  assert.equal(service.status().available, false);
  await assert.rejects(service.start(), code("cancelled"));
  await service.close();
});

test("hard deadline bounds consent even if the host callback ignores cancellation", async () => {
  const { service, calls } = fixture({ timeoutMs: 10, requestConsent: () => new Promise(() => {}) });
  await assert.rejects(service.start(), code("limit_exceeded"));
  assert.deepEqual(calls, []);
  assert.equal(service.status().errorCode, "limit_exceeded");
  await service.close();
});

for (const [text, expected] of [["x".repeat(MAX_TRANSCRIPT_CHARS + 1), "limit_exceeded"],
  ["", "malformed_response"], ["unsafe\u001b[31m", "malformed_response"],
  ["hidden\u202eorder", "malformed_response"]] as const) {
  test(`invalid transcript is bounded and rejected (${expected}, ${text.length} characters)`, async () => {
    const { service } = fixture({ provider: { async transcribe() { return text; }, async synthesize() { assert.fail(); } } });
    await assert.rejects(service.start(), code(expected));
    assert.equal("transcript" in service.status(), false);
    await service.close();
  });
}

test("provider failure is fixed-message only and never leaks raw error text", async () => {
  const { service } = fixture({ provider: {
    async transcribe() { throw new Error("private transcript and credential payload"); },
    async synthesize() { assert.fail(); },
  } });
  await assert.rejects(service.start(), (error: unknown) => {
    assert.ok(error instanceof VoiceError);
    assert.equal(error.message, "Voice provider request failed.");
    assert.equal(error.cause, undefined);
    return true;
  });
  assert.equal(service.status().errorCode, "provider_failure");
  await service.close();
});

test("production ffmpeg adapter uses a fixed 10s recording with existing 30s wall-clock/audio bounds", {
  skip: process.platform !== "darwin",
}, async () => {
  let captured = false;
  const wav = Buffer.from("RIFF0000WAVE");
  const { service, calls } = fixture({ microphone: undefined, executable: "/opt/homebrew/bin/ffmpeg",
    captureRunner: async (command) => {
      captured = true;
      assert.equal(command.executable, "/opt/homebrew/bin/ffmpeg");
      assert.equal(command.args[command.args.indexOf("-t") + 1], "10");
      assert.equal(command.args[command.args.indexOf("-i") + 1], ":0");
      assert.equal(command.args.at(-1), "pipe:1");
      assert.equal(command.maxDurationMs, 30_000);
      assert.equal(command.maxBytes, 10 * 1024 * 1024);
      assert.equal(command.signal.aborted, false);
      return wav;
    } });
  assert.equal(captured, false);
  await service.start();
  assert.equal(captured, true);
  assert.deepEqual(calls, ["consent", "transcribe"]);
  await service.close();
});

test("immediate close never invokes a pending consent callback", async () => {
  const { service, calls } = fixture();
  const pending = service.start();
  const rejected = assert.rejects(pending, code("cancelled"));
  await service.close();
  await rejected;
  assert.deepEqual(calls, []);
});

for (const stage of ["capture", "provider"] as const) {
  test(`hard deadline aborts an uncooperative ${stage}`, async () => {
    let signal!: AbortSignal;
    const { service } = fixture({ timeoutMs: 10,
      ...(stage === "capture" ? { microphone: { captureOnce(options) {
        signal = options.signal; return new Promise<VoiceAudio>(() => {});
      } } } : { provider: { transcribe(_audio, active) {
        signal = active!; return new Promise<string>(() => {});
      }, async synthesize() { assert.fail(); } } }),
    });
    await assert.rejects(service.start(), code("limit_exceeded"));
    assert.equal(signal.aborted, true);
    await service.close();
  });
}

test("a cancelled late result cannot clobber the next operation", async () => {
  const first = deferred<string>();
  const entered = deferred<void>();
  let count = 0;
  const { service } = fixture({ provider: {
    transcribe() { count++; if (count === 1) { entered.resolve(); return first.promise; } return Promise.resolve("new draft"); },
    async synthesize() { assert.fail(); },
  } });
  const pending = service.start();
  await entered.promise;
  service.cancel();
  await assert.rejects(pending, code("cancelled"));
  assert.deepEqual(await service.start(), { transcript: "new draft" });
  first.resolve("old draft");
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(service.status().state, "idle");
  assert.equal("transcript" in service.status(), false);
  await service.close();
});

test("transcripts remain literal: references, markup and slash commands are never executed", async () => {
  const text = "<script>text</script> @file /run https://example.invalid\nSecond line";
  const { service } = fixture({ provider: { async transcribe() { return text; }, async synthesize() { assert.fail(); } } });
  assert.deepEqual(await service.start(), { transcript: text });
  const snapshot = service.status();
  snapshot.state = "closed";
  assert.equal(service.status().state, "idle");
  await service.close();
});
