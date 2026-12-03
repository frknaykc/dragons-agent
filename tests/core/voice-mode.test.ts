import assert from "node:assert/strict";
import test from "node:test";
import { runVoiceLoop, matchesWakeWord } from "../../dist/voice-mode.js";
import { VoiceError, type VoiceAudio, type VoiceService } from "../../dist/voice.js";

const audio: VoiceAudio = { mimeType: "audio/wav", bytes: Uint8Array.of(1) };
function service(transcripts: string[], events: string[]): VoiceService {
  return {
    transcribe: async () => "unused",
    speak: async (text) => { events.push(`speak:${text}`); return audio; },
    captureAndTranscribe: async ({ requestConsent, signal }) => {
      assert.equal(signal?.aborted, false);
      if (await requestConsent() !== true) throw new VoiceError("permission_denied");
      events.push("capture");
      return transcripts.shift() ?? "";
    },
  };
}

test("wake word matches a distinct initial phrase, not an arbitrary substring", () => {
  assert.equal(matchesWakeWord("  Hey Dragon, do it", "hey dragon"), "do it");
  assert.equal(matchesWakeWord("Hey Dragon!", "hey dragon"), "");
  assert.equal(matchesWakeWord("hey dragons do it", "hey dragon"), null);
  assert.equal(matchesWakeWord("please hey dragon do it", "hey dragon"), null);
  assert.equal(matchesWakeWord("hey dragon\ndo it", "hey dragon"), null);
});

test("loop only sends wake-filtered turns, bounds turn count, and obtains fresh consent", async () => {
  const events: string[] = [];
  let consent = 0;
  const result = await runVoiceLoop({ service: service(["background", "Hey Dragon, hello"], events),
    microphone: { captureOnce: async () => audio }, enabled: true, maxTurns: 2, wakeWord: "hey dragon",
    requestConsent: () => { consent++; return true; },
    respond: async (text) => { events.push(`respond:${text}`); return "reply"; },
    play: async () => { events.push("play"); },
  });
  assert.deepEqual(result, { capturedTurns: 2, respondedTurns: 1 });
  assert.equal(consent, 2);
  assert.deepEqual(events, ["capture", "capture", "respond:hello", "speak:reply", "play"]);
});

test("loop is opt-in and rejects invalid wake configuration before touching microphone", async () => {
  const events: string[] = [];
  const options = { service: service(["hey"], events), microphone: { captureOnce: async () => audio },
    requestConsent: () => true, respond: async () => "reply" };
  await assert.rejects(runVoiceLoop({ ...options, maxTurns: 1 }), (e: VoiceError) => e.code === "permission_denied");
  await assert.rejects(runVoiceLoop({ ...options, enabled: true, maxTurns: 1, wakeWord: "  " }), (e: VoiceError) => e.code === "invalid_input");
  await assert.rejects(runVoiceLoop({ ...options, enabled: true, maxTurns: 0 }), (e: VoiceError) => e.code === "invalid_input");
  assert.deepEqual(events, []);
});

test("cancellation interrupts non-cooperative handler and never speaks late replies", async () => {
  const events: string[] = [];
  const controller = new AbortController();
  await assert.rejects(runVoiceLoop({ enabled: true, service: service(["hello"], events),
    microphone: { captureOnce: async () => audio }, requestConsent: () => true, maxTurns: 2,
    signal: controller.signal, respond: async () => { controller.abort(); return "late"; },
  }), (e: VoiceError) => e.code === "cancelled");
  assert.deepEqual(events, ["capture"]);
});

test("handler failures are sanitized and no audio is produced", async () => {
  const events: string[] = [];
  await assert.rejects(runVoiceLoop({ enabled: true, service: service(["hello"], events),
    microphone: { captureOnce: async () => audio }, requestConsent: () => true, maxTurns: 1,
    respond: async () => { throw new Error("private transcript"); },
  }), (e: VoiceError) => e.code === "provider_failure" && !e.message.includes("private"));
  assert.deepEqual(events, ["capture"]);
});
