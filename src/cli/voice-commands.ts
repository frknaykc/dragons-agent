import { constants } from "node:fs";
import { open, realpath, access } from "node:fs/promises";
import { basename, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { createFfmpegMicrophone } from "../voice-microphone.js";
import { matchesWakeWord, runVoiceLoop } from "../voice-mode.js";
import { playVoiceAudio } from "./voice-playback.js";
import { createTimedVoiceService } from "../voice-operations.js";
import { createOpenAIVoiceProvider } from "../provider/openai-voice.js";
import { MAX_VOICE_AUDIO_BYTES, VoiceError, type VoiceAudio, type VoiceMicrophone, type VoiceService } from "../voice.js";

export type VoiceCommand =
  | { kind: "voice"; action: "listen" }
  | { kind: "voice"; action: "converse"; turns: number; wakeWord?: string }
  | { kind: "voice"; action: "transcribe"; filename: string }
  | { kind: "voice"; action: "speak"; text: string; filename: string };

function filename(value: string, suffix: RegExp): string {
  if (!value || value.length > 128 || value !== basename(value) || value === "." || value === ".." ||
      value.startsWith(".") || /(?:secret|credential|token|private|password|auth|key)/i.test(value) ||
      /[\\:\p{C}]/u.test(value) || !suffix.test(value)) throw new VoiceError("invalid_input");
  return value;
}

export function parseVoiceCommand(args: string[]): VoiceCommand {
  if (args.length === 2 && args[1] === "listen") return { kind: "voice", action: "listen" };
  if (args[1] === "converse") {
    let turns = 1;
    let turnsSeen = false;
    let wakeWord: string | undefined;
    for (let i = 2; i < args.length; i += 2) {
      const value = args[i + 1];
      if (!value) throw new VoiceError("invalid_input");
      if (args[i] === "--turns" && !turnsSeen && /^[1-3]$/.test(value)) { turns = Number(value); turnsSeen = true; }
      else if (args[i] === "--wake-word" && wakeWord === undefined) {
        matchesWakeWord("", value);
        wakeWord = value;
      } else throw new VoiceError("invalid_input");
    }
    return { kind: "voice", action: "converse", turns, wakeWord };
  }
  if (args.length === 3 && args[1] === "transcribe") {
    return { kind: "voice", action: "transcribe", filename: filename(args[2]!, /\.(wav|mp3|m4a|webm|ogg)$/i) };
  }
  if (args.length === 4 && args[1] === "speak") {
    return { kind: "voice", action: "speak", text: args[2]!, filename: filename(args[3]!, /\.mp3$/i) };
  }
  throw new Error("Use dragons voice transcribe <top-level audio.wav|mp3|m4a|webm|ogg>, dragons voice speak <quoted text> <new top-level output.mp3>, dragons voice listen, or dragons voice converse [--turns 1..3] [--wake-word phrase] (macOS TTY, per-capture consent).");
}

const mime: Record<string, VoiceAudio["mimeType"]> = {
  wav: "audio/wav", mp3: "audio/mpeg", m4a: "audio/mp4", webm: "audio/webm", ogg: "audio/ogg",
};

function validAudioHeader(bytes: Uint8Array, type: string): boolean {
  const prefix = Buffer.from(bytes.subarray(0, 12));
  if (type === "wav") return prefix.toString("ascii", 0, 4) === "RIFF" && prefix.toString("ascii", 8, 12) === "WAVE";
  if (type === "ogg") return prefix.toString("ascii", 0, 4) === "OggS";
  if (type === "m4a") return prefix.toString("ascii", 4, 8) === "ftyp";
  if (type === "webm") return prefix.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  return type === "mp3" && (prefix.toString("ascii", 0, 3) === "ID3" ||
    bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0);
}

async function readAudio(workspace: string, name: string): Promise<VoiceAudio> {
  const path = join(workspace, name);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size === 0 || info.size > MAX_VOICE_AUDIO_BYTES) throw new VoiceError("invalid_input");
    const buffer = Buffer.allocUnsafe(info.size + 1);
    let offset = 0;
    while (offset < buffer.byteLength) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.byteLength - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== info.size) throw new VoiceError("invalid_input");
    const bytes = buffer.subarray(0, offset);
    const extension = name.split(".").pop()!.toLowerCase();
    if (!validAudioHeader(bytes, extension)) throw new VoiceError("invalid_input");
    return { bytes: Uint8Array.from(bytes), mimeType: mime[extension]! };
  } finally {
    await handle.close();
  }
}

/** Explicit foreground CLI commands: no model tool or implicit microphone/network access. */
export async function runVoiceCommand(options: {
  command: VoiceCommand;
  workspace: string;
  write: (text: string) => void;
  service?: VoiceService;
  apiKey?: string;
  signal?: AbortSignal;
  input?: NodeJS.ReadableStream;
  /** Trusted host/test adapters; no model-supplied microphone or consent callback. */
  microphone?: VoiceMicrophone;
  requestConsent?: (signal?: AbortSignal) => boolean | Promise<boolean>;
  /** Trusted host's normal agent runner, never a model-supplied callback. */
  respond?: (transcript: string, signal: AbortSignal) => Promise<string>;
  play?: (audio: VoiceAudio, signal: AbortSignal) => Promise<void>;
}): Promise<void> {
  const { command, write, signal } = options;
  if (signal?.aborted) throw new VoiceError("cancelled");
  const workspace = await realpath(options.workspace);
  const service = options.service ?? (options.apiKey?.trim()
    ? createTimedVoiceService(createOpenAIVoiceProvider({ apiKey: options.apiKey })) : undefined);
  if (!service) throw new Error("Voice commands require OPENAI_API_KEY; no provider request was made.");
  if (command.action === "listen" || command.action === "converse") {
    if (process.platform !== "darwin" || !((options.input ?? process.stdin) as { isTTY?: boolean }).isTTY || !process.stdout.isTTY) {
      throw new Error("Microphone capture requires a macOS interactive terminal on stdin and stdout.");
    }
    let executable: string | undefined;
    if (!options.microphone) {
      for (const candidate of ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"]) {
        try { await access(candidate, constants.X_OK); executable = await realpath(candidate); break; } catch { /* try next trusted installation */ }
      }
      if (!executable) throw new Error("Microphone capture requires ffmpeg in a standard macOS installation path.");
    }
    const microphone = options.microphone ?? createFfmpegMicrophone({ enabled: true, executable: executable! });
    const requestConsent = options.requestConsent ?? (async (stepSignal?: AbortSignal) => {
      const reader = createInterface({ input: options.input ?? process.stdin, output: process.stdout });
      try { return (await reader.question(command.action === "converse"
        ? "Record microphone and send audio to OpenAI; send transcript to agent and reply to OpenAI TTS? Type yes: "
        : "Record microphone for up to 30 seconds and send audio to OpenAI for transcription? Type yes: ",
      { signal: stepSignal ?? signal })).trim() === "yes"; }
      finally { reader.close(); }
    });
    write("Microphone will not activate until consent is granted.\n");
    if (command.action === "converse") {
      if (!options.respond) throw new Error("Voice conversation requires the foreground agent runner.");
      const result = await runVoiceLoop({ enabled: true, service, microphone, requestConsent, respond: options.respond,
        play: options.play ?? playVoiceAudio, maxTurns: command.turns, maxDurationMs: 300_000,
        wakeWord: command.wakeWord, signal });
      write(`Voice conversation ended (${result.capturedTurns} captures, ${result.respondedTurns} replies).\n`);
      return;
    }
    const transcript = await service.captureAndTranscribe({ microphone, requestConsent, signal });
    write(`${transcript}\n`);
    return;
  }
  if (command.action === "transcribe") {
    const audio = await readAudio(workspace, filename(command.filename, /\.(wav|mp3|m4a|webm|ogg)$/i));
    const transcript = await service.transcribe(audio, signal);
    write(`${transcript}\n`);
    return;
  }
  const name = filename(command.filename, /\.mp3$/i);
  // Claim the destination before the paid request. Never overwrite an existing file, even a link.
  const path = join(workspace, name);
  const handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  let complete = false;
  try {
    const audio = await service.speak(command.text, signal);
    if (signal?.aborted) throw new VoiceError("cancelled");
    if (audio.mimeType !== "audio/mpeg" || audio.bytes.byteLength > MAX_VOICE_AUDIO_BYTES) throw new VoiceError("malformed_response");
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1) throw new VoiceError("invalid_input");
    await handle.writeFile(audio.bytes);
    complete = true;
  } finally {
    await handle.close();
    if (!complete) {
      // Deleting after a failure can erase another writer's replacement; leave the empty private reservation.
      write(`Voice output reservation may remain at ${path}.\n`);
    }
  }
  write(`Created ${path}\n`);
}
