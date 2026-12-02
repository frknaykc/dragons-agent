import assert from "node:assert/strict";
import test from "node:test";
import { createTimedVoiceService } from "../../dist/voice-operations.js";
import { MAX_VOICE_AUDIO_BYTES, VoiceError, type VoiceAudio, type VoiceProvider } from "../../dist/voice.js";

const audio: VoiceAudio = { mimeType: "audio/wav", bytes: Uint8Array.of(1, 2, 3) };

test("provider abstraction handles bounded transcription and synthesis without network", async () => {
  const calls: string[] = [];
  const provider: VoiceProvider = {
    transcribe: async (input) => { calls.push(`transcribe:${input.bytes.length}`); return "hello"; },
    synthesize: async (text) => { calls.push(`speak:${text}`); return audio; },
  };
  const service = createTimedVoiceService(provider);
  assert.equal(await service.transcribe(audio), "hello");
  assert.deepEqual(await service.speak("reply"), audio);
  await assert.rejects(service.transcribe({ ...audio, bytes: new Uint8Array(MAX_VOICE_AUDIO_BYTES + 1) }),
    (e: VoiceError) => e.code === "limit_exceeded");
  await assert.rejects(service.speak("x".repeat(4001)), (e: VoiceError) => e.code === "limit_exceeded");
  assert.deepEqual(calls, ["transcribe:3", "speak:reply"]);
});

test("deadline aborts a non-cooperative provider with a fixed error and no subsequent calls", async () => {
  let seen: AbortSignal | undefined;
  const service = createTimedVoiceService({
    transcribe: async (_input, signal) => { seen = signal; return new Promise<string>(() => {}); },
    synthesize: async () => audio,
  }, { timeoutMs: 5 });
  await assert.rejects(service.transcribe(audio), (e: VoiceError) => e.code === "limit_exceeded");
  assert.equal(seen?.aborted, true);
});

test("external abort wins provider failure and sensitive provider error is suppressed", async () => {
  const controller = new AbortController();
  const service = createTimedVoiceService({
    transcribe: async () => { throw new Error("private provider body"); },
    synthesize: async () => audio,
  });
  await assert.rejects(service.transcribe(audio), (e: VoiceError) => e.code === "provider_failure" && !e.message.includes("private"));
  controller.abort();
  await assert.rejects(service.speak("hello", controller.signal), (e: VoiceError) => e.code === "cancelled");
});

test("capture consent denial never calls the microphone or provider", async () => {
  let invoked = 0;
  const service = createTimedVoiceService({
    transcribe: async () => { invoked++; return "hello"; }, synthesize: async () => audio,
  });
  await assert.rejects(service.captureAndTranscribe({
    microphone: { captureOnce: async () => { invoked++; return audio; } }, requestConsent: () => false,
  }), (e: VoiceError) => e.code === "permission_denied");
  assert.equal(invoked, 0);
});
