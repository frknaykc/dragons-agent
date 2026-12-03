import assert from "node:assert/strict";
import test from "node:test";
import { createOpenAIVoiceProvider } from "../../dist/provider/openai-voice.js";
import { createVoiceService, MAX_VOICE_AUDIO_BYTES, VoiceError } from "../../dist/voice.js";

const audio = () => ({ bytes: Uint8Array.from([1, 2, 3]), mimeType: "audio/webm" as const });
const errorCode = (code: VoiceError["code"]) => (error: unknown) => error instanceof VoiceError && error.code === code;
const fixture = (transport: typeof fetch) => createVoiceService(createOpenAIVoiceProvider({ apiKey: "fixture-only-key", transport }));

test("transcription sends bounded multipart upload to HTTPS and extracts text only", async () => {
  let calls = 0;
  const service = fixture(async (input, init) => {
    calls++;
    assert.equal(input, "https://api.openai.com/v1/audio/transcriptions");
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.credentials, "omit");
    assert.equal((init?.headers as Record<string, string>).authorization, "Bearer fixture-only-key");
    const form = init?.body as FormData;
    assert.equal(form.get("model"), "gpt-4o-mini-transcribe");
    const file = form.get("file") as File;
    assert.equal(file.name, "recording.webm");
    assert.equal(file.type, "audio/webm");
    assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [1, 2, 3]);
    return Response.json({ text: "recognized", secret: "must not surface" });
  });
  assert.equal(await service.transcribe(audio()), "recognized");
  assert.equal(calls, 1);
});

test("speech sends bounded JSON and reads audio/mpeg without relying on content-length", async () => {
  const service = fixture(async (input, init) => {
    assert.equal(input, "https://api.openai.com/v1/audio/speech");
    assert.deepEqual(JSON.parse(init?.body as string), { model: "tts-1", voice: "alloy", input: "hello", response_format: "mp3" });
    return new Response(Uint8Array.from([7, 8]), { headers: { "content-type": "audio/mpeg" } });
  });
  const result = await service.speak("hello");
  assert.equal(result.mimeType, "audio/mpeg");
  assert.deepEqual([...result.bytes], [7, 8]);
});

test("invalid endpoint and transport responses fail closed with no leaked provider body", async () => {
  for (const baseURL of ["http://api.openai.com/v1", "https://user:secret@api.openai.com/v1", "https://api.openai.com/v1?q=secret", "https://api.openai.com/v1#fragment"]) {
    assert.throws(() => createOpenAIVoiceProvider({ apiKey: "fixture", baseURL }), errorCode("invalid_input"));
  }
  assert.throws(() => createOpenAIVoiceProvider({ apiKey: "" }), errorCode("invalid_input"));
  const denied = fixture(async () => new Response("private provider response", { status: 401 }));
  await assert.rejects(denied.transcribe(audio()), (error: unknown) => error instanceof VoiceError && error.code === "provider_failure" && !error.message.includes("private"));
  await assert.rejects(fixture(async () => { throw Error("secret transport failure"); }).speak("hi"), (error: unknown) => error instanceof VoiceError && error.code === "provider_failure" && !error.message.includes("secret"));
  await assert.rejects(fixture(async () => new Response("not json", { headers: { "content-type": "text/plain" } })).transcribe(audio()), errorCode("malformed_response"));
  await assert.rejects(fixture(async () => new Response('{"notText":"x"}', { headers: { "content-type": "application/json" } })).transcribe(audio()), errorCode("malformed_response"));
  await assert.rejects(fixture(async () => Response.json({ text: "" })).transcribe(audio()), errorCode("malformed_response"));
});

test("provider response streams enforce byte limits even when advertised size lies", async () => {
  const oversizedAudio = fixture(async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(MAX_VOICE_AUDIO_BYTES)); controller.enqueue(Uint8Array.of(3)); controller.close(); },
  }), { headers: { "content-type": "audio/mpeg", "content-length": "1" } }));
  await assert.rejects(oversizedAudio.speak("hi"), errorCode("limit_exceeded"));
  const oversizedTranscript = fixture(async () => new Response("a".repeat(33 * 1024), { headers: { "content-type": "application/json" } }));
  await assert.rejects(oversizedTranscript.transcribe(audio()), errorCode("limit_exceeded"));
  const advertised = fixture(async () => new Response("x", { headers: { "content-type": "audio/mpeg", "content-length": String(MAX_VOICE_AUDIO_BYTES + 1) } }));
  await assert.rejects(advertised.speak("hi"), errorCode("limit_exceeded"));
});

test("aborted requests cannot call transport or return late response", async () => {
  const abort = new AbortController();
  abort.abort();
  let calls = 0;
  const service = fixture(async () => { calls++; return Response.json({ text: "late" }); });
  await assert.rejects(service.transcribe(audio(), abort.signal), errorCode("cancelled"));
  assert.equal(calls, 0);
  const inFlight = new AbortController();
  const pending = fixture(async () => { inFlight.abort(); return Response.json({ text: "late" }); }).transcribe(audio(), inFlight.signal);
  await assert.rejects(pending, errorCode("cancelled"));
});
