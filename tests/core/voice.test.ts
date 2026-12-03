import assert from "node:assert/strict";
import test from "node:test";
import {
  createVoiceService, MAX_VOICE_AUDIO_BYTES, MAX_VOICE_TEXT_CHARS,
  MAX_TRANSCRIPT_CHARS, MAX_MICROPHONE_DURATION_MS, VoiceError,
  type VoiceAudio, type VoiceMicrophone, type VoiceProvider,
} from "../../dist/voice.js";

const audio = (): VoiceAudio => ({ bytes: Uint8Array.from([1, 2, 3]), mimeType: "audio/wav" });
const provider = (): VoiceProvider => ({
  async transcribe() { return "hello"; },
  async synthesize() { return { bytes: Uint8Array.from([4, 5]), mimeType: "audio/mpeg" }; },
});
const errorCode = (code: VoiceError["code"]) => (error: unknown) => error instanceof VoiceError && error.code === code && !Object.hasOwn(error, "cause");

test("bounded audio/text inputs and outputs, with copies across service boundary", async () => {
  const input = audio();
  let seen: VoiceAudio | undefined;
  const service = createVoiceService({
    ...provider(),
    async transcribe(value) { seen = value; return "hello"; },
  });
  assert.equal(await service.transcribe(input), "hello");
  assert.notEqual(seen!.bytes, input.bytes);
  input.bytes[0] = 9;
  assert.equal(seen!.bytes[0], 1);
  const spoken = await service.speak("hello");
  assert.deepEqual([...spoken.bytes], [4, 5]);
  await assert.rejects(service.transcribe({ ...audio(), bytes: new Uint8Array(0) }), errorCode("invalid_input"));
  await assert.rejects(service.transcribe({ ...audio(), bytes: new Uint8Array(MAX_VOICE_AUDIO_BYTES + 1) }), errorCode("limit_exceeded"));
  await assert.rejects(service.speak(" "), errorCode("invalid_input"));
  await assert.rejects(service.speak("x".repeat(MAX_VOICE_TEXT_CHARS + 1)), errorCode("limit_exceeded"));
  await assert.rejects(createVoiceService({ ...provider(), async transcribe() { return "x".repeat(MAX_TRANSCRIPT_CHARS + 1); } }).transcribe(audio()), errorCode("limit_exceeded"));
  await assert.rejects(createVoiceService({ ...provider(), async transcribe() { return ""; } }).transcribe(audio()), errorCode("malformed_response"));
  await assert.rejects(createVoiceService({ ...provider(), async synthesize() { return { ...audio(), bytes: new Uint8Array(MAX_VOICE_AUDIO_BYTES + 1) }; } }).speak("hi"), errorCode("limit_exceeded"));
  await assert.rejects(createVoiceService({ ...provider(), async synthesize() { return { ...audio(), bytes: new Uint8Array(0) }; } }).speak("hi"), errorCode("malformed_response"));
});

test("one-shot microphone requires fresh affirmative consent and sends hard capture budget", async () => {
  let captures = 0;
  let requests = 0;
  const microphone: VoiceMicrophone = { async captureOnce(options) {
    captures++;
    assert.equal(options.maxBytes, MAX_VOICE_AUDIO_BYTES);
    assert.equal(options.maxDurationMs, MAX_MICROPHONE_DURATION_MS);
    assert.equal(options.signal.aborted, false);
    return audio();
  } };
  const service = createVoiceService(provider());
  await assert.rejects(service.captureAndTranscribe({ microphone, requestConsent: () => { requests++; return false; } }), errorCode("permission_denied"));
  assert.equal(captures, 0);
  assert.equal(await service.captureAndTranscribe({ microphone, requestConsent: () => { requests++; return true; } }), "hello");
  assert.equal(requests, 2);
  assert.equal(captures, 1);
  await assert.rejects(service.captureAndTranscribe({ microphone: { async captureOnce() { return { ...audio(), bytes: new Uint8Array(MAX_VOICE_AUDIO_BYTES + 1) }; } }, requestConsent: () => true }), errorCode("limit_exceeded"));
});

test("cancellation pre-empts capture and drops late provider results; errors redact underlying content", async () => {
  const stopped = new AbortController();
  stopped.abort();
  const service = createVoiceService(provider());
  let consent = false;
  await assert.rejects(service.captureAndTranscribe({ microphone: { async captureOnce() { throw Error("must not capture"); } }, requestConsent: () => { consent = true; return true; }, signal: stopped.signal }), errorCode("cancelled"));
  assert.equal(consent, false);
  const captureAbort = new AbortController();
  let deviceSignal: AbortSignal | undefined;
  const pending = service.captureAndTranscribe({ microphone: { captureOnce({ signal }) { deviceSignal = signal; return new Promise(() => {}); } }, requestConsent: () => true, signal: captureAbort.signal });
  // Consent resolves asynchronously before the device is opened.
  while (!deviceSignal) await Promise.resolve();
  captureAbort.abort();
  await assert.rejects(pending, errorCode("cancelled"));
  assert.equal(deviceSignal.aborted, true);
  const raw = "provider-secret-body";
  await assert.rejects(createVoiceService({ ...provider(), async transcribe() { throw Error(raw); } }).transcribe(audio()), (error: unknown) => error instanceof VoiceError && error.code === "provider_failure" && !error.message.includes(raw));
  const abort = new AbortController();
  const request = createVoiceService({ ...provider(), transcribe() { return new Promise(() => {}); } }).transcribe(audio(), abort.signal);
  abort.abort();
  await assert.rejects(request, errorCode("cancelled"));
});
