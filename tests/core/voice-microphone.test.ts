import assert from "node:assert/strict";
import test from "node:test";
import { createFfmpegMicrophone, runVoiceCaptureCommand, type VoiceCaptureCommand } from "../../dist/voice-microphone.js";
import { EventEmitter } from "node:events";
import type { spawn } from "node:child_process";
import { MAX_VOICE_AUDIO_BYTES, VoiceError } from "../../dist/voice.js";

const wav = Uint8Array.from(Buffer.from("524946460000000057415645", "hex"));
test("microphone refuses implicit activation and uses a fixed local capture command", async () => {
  const calls: VoiceCaptureCommand[] = [];
  const run = async (command: VoiceCaptureCommand) => { calls.push(command); return wav; };
  assert.throws(() => createFfmpegMicrophone({ executable: "/usr/local/bin/ffmpeg", run }), (e: VoiceError) => e.code === "permission_denied");
  const mic = createFfmpegMicrophone({ enabled: true, executable: "/usr/local/bin/ffmpeg", run });
  const controller = new AbortController();
  const data = await mic.captureOnce({ signal: controller.signal, maxBytes: MAX_VOICE_AUDIO_BYTES, maxDurationMs: 500 });
  assert.equal(data.mimeType, "audio/wav");
  assert.deepEqual(data.bytes, wav);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.executable, "/usr/local/bin/ffmpeg");
  assert.deepEqual(calls[0]?.args, ["-nostdin", "-hide_banner", "-loglevel", "error", "-f", "avfoundation",
    "-i", ":0", "-t", "0.5", "-ar", "16000", "-ac", "1", "-f", "wav", "pipe:1"]);
});

test("microphone bounds duration and bytes, rejects invalid executable and drops provider error text", async () => {
  assert.throws(() => createFfmpegMicrophone({ enabled: true, executable: "ffmpeg" }), (e: VoiceError) => e.code === "invalid_input");
  let invoked = 0;
  const mic = createFfmpegMicrophone({ enabled: true, executable: "/opt/ffmpeg", run: async () => {
    invoked++;
    throw new Error("private stderr from recorder");
  } });
  const controller = new AbortController();
  await assert.rejects(mic.captureOnce({ signal: controller.signal, maxBytes: 1, maxDurationMs: 500 }),
    (e: VoiceError) => e.code === "invalid_input");
  assert.equal(invoked, 0);
  await assert.rejects(mic.captureOnce({ signal: controller.signal, maxBytes: 100, maxDurationMs: 500 }),
    (e: VoiceError) => e.code === "provider_failure" && !e.message.includes("private"));
  assert.equal(invoked, 1);
});

test("process runner caps streaming output and kills child without reading stderr", async () => {
  const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; kill: (signal: string) => boolean };
  child.stdout = new EventEmitter();
  const kills: string[] = [];
  child.kill = (signal) => { kills.push(signal); return true; };
  const calls: unknown[] = [];
  const fakeSpawn = ((exe: string, args: string[], opts: unknown) => {
    calls.push(exe, args, opts);
    return child;
  }) as unknown as typeof spawn;
  const controller = new AbortController();
  const capture = runVoiceCaptureCommand({ executable: "/opt/ffmpeg", args: ["-f", "wav"],
    signal: controller.signal, maxBytes: 12, maxDurationMs: 500 }, fakeSpawn);
  child.stdout.emit("data", Buffer.alloc(13));
  await assert.rejects(capture, (e: VoiceError) => e.code === "limit_exceeded");
  assert.deepEqual(kills, ["SIGKILL"]);
  assert.equal(calls[0], "/opt/ffmpeg");
  assert.deepEqual(calls[1], ["-f", "wav"]);
  assert.deepEqual(calls[2], { shell: false, stdio: ["ignore", "pipe", "ignore"], env: { PATH: "/usr/bin:/bin" }, windowsHide: true });
});

test("process runner aborts an unresponsive child", async () => {
  const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; kill: (signal: string) => boolean };
  child.stdout = new EventEmitter();
  let killed = false;
  child.kill = () => { killed = true; return true; };
  const controller = new AbortController();
  const pending = runVoiceCaptureCommand({ executable: "/opt/ffmpeg", args: [],
    signal: controller.signal, maxBytes: 12, maxDurationMs: 500 }, (() => child) as unknown as typeof spawn);
  controller.abort();
  await assert.rejects(pending, (e: VoiceError) => e.code === "cancelled");
  assert.equal(killed, true);
});

test("microphone abort interrupts a non-cooperative runner and ignores its late data", async () => {
  const controller = new AbortController();
  const mic = createFfmpegMicrophone({ enabled: true, executable: "/opt/ffmpeg", run: async () => new Promise<Uint8Array>(() => {}) });
  const pending = mic.captureOnce({ signal: controller.signal, maxBytes: 100, maxDurationMs: 500 });
  controller.abort();
  await assert.rejects(pending, (e: VoiceError) => e.code === "cancelled");
});
