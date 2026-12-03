import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { main, parseCliCommand } from "../../dist/cli.js";
import { createVoiceService } from "../../dist/voice.js";

const service = {
  async transcribe(audio: { mimeType: string; bytes: Uint8Array }) {
    assert.equal(audio.mimeType, "audio/wav");
    assert.equal(Buffer.from(audio.bytes).toString(), "RIFF\x00\x00\x00\x00WAVE");
    return "spoken text";
  },
  async speak(text: string) {
    assert.equal(text, "hello");
    return { mimeType: "audio/mpeg" as const, bytes: new Uint8Array([1, 2, 3]) };
  },
  async captureAndTranscribe() { throw new Error("microphone must not start"); },
};

test("voice CLI parses explicit commands and rejects path escapes", () => {
  assert.deepEqual(parseCliCommand(["voice", "transcribe", "sample.wav"]),
    { kind: "voice", action: "transcribe", filename: "sample.wav" });
  assert.deepEqual(parseCliCommand(["voice", "speak", "hello", "reply.mp3"]),
    { kind: "voice", action: "speak", text: "hello", filename: "reply.mp3" });
  for (const path of ["../secret.wav", "nested/file.wav", "C:\\secret.wav", "secret.txt", "/tmp/audio.wav"]) {
    assert.throws(() => parseCliCommand(["voice", "transcribe", path]));
  }
  assert.deepEqual(parseCliCommand(["voice", "listen"]), { kind: "voice", action: "listen" });
  assert.deepEqual(parseCliCommand(["voice", "converse", "--turns", "2", "--wake-word", "Dragons"]),
    { kind: "voice", action: "converse", turns: 2, wakeWord: "Dragons" });
  assert.deepEqual(parseCliCommand(["voice", "converse"]), { kind: "voice", action: "converse", turns: 1, wakeWord: undefined });
  for (const args of [["--turns", "4"], ["--turns", "1", "--turns", "1"], ["--wake-word", "!"],
    ["--wake-word", "Dragons", "--wake-word", "Dragons"], ["--play"], ["--turns"]]) {
    assert.throws(() => parseCliCommand(["voice", "converse", ...args]));
  }
  assert.throws(() => parseCliCommand(["voice", "listen", "--background"]));
});

test("voice CLI reads one bounded regular audio file and writes new private audio without overwrite", async () => {
  const root = await mkdtemp(join(tmpdir(), "dragons-voice-cli-"));
  const output: string[] = [];
  const common = { workingDirectory: root, configPath: join(root, "config.json"), voiceService: service,
    write: (text: string) => output.push(text) };
  try {
    await writeFile(join(root, "sample.wav"), "RIFF\x00\x00\x00\x00WAVE");
    await writeFile(join(root, "bad.wav"), "not audio");
    await assert.rejects(main(["voice", "transcribe", "bad.wav"], common));
    await main(["voice", "transcribe", "sample.wav"], common);
    assert.match(output.join(""), /spoken text/);
    await main(["voice", "speak", "hello", "reply.mp3"], common);
    assert.deepEqual(await readFile(join(root, "reply.mp3")), Buffer.from([1, 2, 3]));
    await assert.rejects(main(["voice", "speak", "hello", "reply.mp3"], common));
    assert.deepEqual(await readFile(join(root, "reply.mp3")), Buffer.from([1, 2, 3]));
    await symlink(join(root, "sample.wav"), join(root, "linked.wav"));
    await assert.rejects(main(["voice", "transcribe", "linked.wav"], common));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("microphone command refuses piped/non-interactive operation before capture", async () => {
  const root = await mkdtemp(join(tmpdir(), "dragons-voice-cli-mic-"));
  let captured = false;
  try {
    await assert.rejects(main(["voice", "listen"], {
      workingDirectory: root, configPath: join(root, "config.json"), voiceService: {
        ...service, async captureAndTranscribe() { captured = true; return "secret"; },
      }, write: () => {},
    }), /interactive terminal/);
    assert.equal(captured, false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("voice CLI fails closed without a provider and never creates output", async () => {
  const root = await mkdtemp(join(tmpdir(), "dragons-voice-cli-no-key-"));
  try {
    await assert.rejects(main(["voice", "speak", "hello", "reply.mp3"], {
      workingDirectory: root, configPath: join(root, "config.json"), write: () => {},
    }), /OPENAI_API_KEY/);
    await assert.rejects(readFile(join(root, "reply.mp3")));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("voice converse routes transcript through the normal agent and plays only its final reply", async () => {
  const root = await mkdtemp(join(tmpdir(), "dragons-voice-cli-loop-"));
  const input = new PassThrough() as PassThrough & { isTTY: boolean };
  input.isTTY = true;
  const previous = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
  Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
  const events: string[] = [];
  let captures = 0;
  const voiceService = createVoiceService({
    async transcribe() { events.push("transcribed"); return captures === 1
      ? "Dragons @image(missing.png) what time is it?" : "Dragons follow-up"; },
    async synthesize(text) { events.push(`synthesized:${text}`); return { mimeType: "audio/mpeg", bytes: new Uint8Array([1, 2]) }; },
  });
  try {
    await main(["voice", "converse", "--turns", "2", "--wake-word", "Dragons"], {
      workingDirectory: root, configPath: join(root, "config.json"), voiceService,
      model: { async respond(request) {
        events.push(`model:${request.task}`);
        return { responseId: "voice-model", text: "It is a test.", toolCalls: [] };
      } }, tools: [], input, write: () => {},
      voiceHost: {
        microphone: { async captureOnce() { captures++; events.push("captured"); return { mimeType: "audio/wav", bytes: new Uint8Array([1]) }; } },
        requestConsent: () => { events.push("consented"); return true; },
        play: async (audio) => { assert.deepEqual(audio.bytes, new Uint8Array([1, 2])); events.push("played"); },
      },
    });
    assert.deepEqual(events, ["consented", "captured", "transcribed",
      "model:Spoken request: @image(missing.png) what time is it?", "synthesized:It is a test.", "played",
      "consented", "captured", "transcribed",
      "model:Previous spoken turns:\nUser: @image(missing.png) what time is it?\nAgent: It is a test.\nSpoken request: follow-up",
      "synthesized:It is a test.", "played"]);
  } finally {
    if (previous) Object.defineProperty(process.stdout, "isTTY", previous);
    else Reflect.deleteProperty(process.stdout, "isTTY");
    input.destroy();
    await rm(root, { recursive: true, force: true });
  }
});

test("voice converse refuses non-interactive execution before any microphone or agent work", async () => {
  let called = false;
  await assert.rejects(main(["voice", "converse"], {
    voiceService: { ...service, async captureAndTranscribe() { called = true; return "text"; } },
    model: { async respond() { called = true; throw new Error("unexpected"); } }, write: () => {},
  }), /interactive terminal/);
  assert.equal(called, false);
});
